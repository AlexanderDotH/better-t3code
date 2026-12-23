// Reads names out of the syntax trees of a checkout: everything that is code but cannot be
// imported outside its app, such as components, menus, routes and test titles.
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import ts from "typescript-legacy";

import { gitLines } from "../check-changed.ts";

export interface Entry {
  /** The file it was first seen in. Only for the reader of a report, never compared. */
  at?: string;
  value?: string;
  /** What belongs to the name: options of a union, inputs of a tool, workspaces that show a text. */
  items?: Array<string>;
  /** How often the name is declared, for test titles that occur more than once. */
  count?: number;
  /** How many places outside tests mention it, not counting its own declaration. */
  uses?: number;
  /** Where the program acts on it, as "<workspace> <declaration>". */
  readers?: Array<string>;
  /** The settings pages that show it, same form. */
  pages?: Array<string>;
}
export type Section = Record<string, Entry>;
export type Sections = Record<string, Section>;

interface Places {
  readonly readers: Set<string>;
  readonly pages: Set<string>;
}

const SOURCE = /^(apps|packages)\/.*\.(ts|tsx|css)$/;
const GENERATED =
  /(^|\/)(node_modules|dist|build|release|\.astro|ios|android)\/|\.d\.ts$|\.gen\.ts$/;
const TEST =
  /\.(test|spec|testkit|fixture)\.tsx?$|(^|\/)(test|tests|testkit|testing|__tests__|fixtures|test-fixtures)\//;
const CLIENT = /^apps\/(web|desktop|mobile|mobile-nitro)\//;
const MENU_FILE = /ContextMenu|MenuAction|MenuPopup|AnchoredMenu|menuActions|threadMenu/i;
const TEXT_GENERATION = /textGeneration/i;
const ENVIRONMENT_NAME = /^T3(CODE)?_[A-Z0-9_]+$/;
const HTTP_METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS", "*"]);
const TEXT_TAGS = new Set(["gt", "msg", "gtx", "translate"]);
const TEXT_ATTRIBUTES = new Set(["aria-label", "title", "label", "placeholder", "description"]);
/** `export const READ_PATH = "/read"`: other files use it by name. */
const SHARED_TEXT = /^export const ([A-Z][A-Z0-9_]+)(?:: \w+)? =\s+"([^"\n]*)"/gm;
const FLAG_KIND =
  /^(String|Boolean|Int|Finite|Date|Literals|ChoiceWithValue|Path|File|Directory|Redacted)$/i;
/** Interfaces whose members are the names a client can store or call. */
const MEMBER_SECTIONS: ReadonlyArray<readonly [RegExp, string]> = [
  [/^(BetterT3\w*)?DesktopBridge$/, "desktopBridge"],
  [/^(BetterT3\w*)?DesktopSettings$/, "desktopSettings"],
  [/^(BetterT3\w*)?Preferences$/, "deviceSettings"],
];

/** Settings pages, their search and their previews show a setting, they do not act on it. */
const isSettingsSurface = (file: string, declaration: string) =>
  // The desktop shell stores settings in a folder of that name, its pages are the web app's.
  !file.startsWith("apps/desktop/") &&
  (/(^|\/)settings\/|interfaceLanguageCatalog|(^|\/)i18n\//i.test(file) ||
    /settings(Panel|Page|Search|Layout|Section|Preview|Catalog|Controls|Row|Sheet|Screen)/i.test(
      `${file.split("/").at(-1)} ${declaration}`,
    ));

/** Files that declare settings, switches and permissions: a name there is no use of it. */
const isDefinition = (file: string) =>
  file.startsWith("packages/contracts/") ||
  /(^|\/)(mobile-preferences|preferences(\.logic)?|DesktopAppSettings|keybindings|(RpcAuthorization|rpcScopes|clientRpcPermissions|rpcAggregates|RpcInstrumentation))\.ts$/.test(
    file,
  );

export const isSource = (file: string) => SOURCE.test(file) && !GENERATED.test(file);

/** Vendored sources are not ours; dependencies link back into the tree, so they are never entered. */
const FOREIGN_FOLDER = /^(node_modules|\.git|\.repos)$/;

export const listFiles = Effect.fn("sourceScan.listFiles")(function* (root: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const walk = (folder: string): Effect.Effect<Array<string>> =>
    fs.readDirectory(path.join(root, folder)).pipe(
      Effect.map((names) => names.filter((name) => !FOREIGN_FOLDER.test(name))),
      Effect.flatMap(
        Effect.forEach(
          (name) => {
            const file = folder === "" ? name : `${folder}/${name}`;
            return fs.stat(path.join(root, file)).pipe(
              Effect.flatMap(({ type }) =>
                type === "Directory"
                  ? // Git lists a linked folder as one file.
                    fs.readLink(path.join(root, file)).pipe(
                      Effect.map(() => [file]),
                      Effect.catch(() => walk(file)),
                    )
                  : Effect.succeed([file]),
              ),
              Effect.orElseSucceed((): Array<string> => []),
            );
          },
          { concurrency: 8 },
        ),
      ),
      Effect.map((lists) => lists.flat()),
      Effect.orElseSucceed((): Array<string> => []),
    );
  const files = yield* gitLines(root, [
    "ls-files",
    "--cached",
    "--others",
    "--exclude-standard",
  ]).pipe(
    // An exported tree has no index of its own.
    Effect.catch(() => walk("")),
  );
  return [...new Set(files)]
    .filter((file) => !file.split("/").some((part) => FOREIGN_FOLDER.test(part)))
    .sort();
});

const workspaceOf = (file: string) => file.split("/")[1]!;
const clean = (text: string) => text.replace(/\s+/g, " ").trim();

const nameOf = (node: ts.PropertyName | ts.JsxAttributeName | undefined): string | undefined =>
  node && (ts.isIdentifier(node) || ts.isStringLiteralLike(node)) ? node.text : undefined;

const declaredNames = (statement: ts.Statement): Array<string> => {
  if (ts.isVariableStatement(statement)) {
    return statement.declarationList.declarations.flatMap(({ name }) =>
      ts.isIdentifier(name)
        ? [name.text]
        : name.elements.flatMap((element) =>
            ts.isBindingElement(element) && ts.isIdentifier(element.name)
              ? [element.name.text]
              : [],
          ),
    );
  }
  return (ts.isFunctionDeclaration(statement) ||
    ts.isClassDeclaration(statement) ||
    ts.isInterfaceDeclaration(statement) ||
    ts.isTypeAliasDeclaration(statement) ||
    ts.isEnumDeclaration(statement)) &&
    statement.name
    ? [statement.name.text]
    : [];
};

/** The last name of `a.b.c`, `a`, or of a call to it. */
const calleeName = (node: ts.Expression): string | undefined => {
  if (ts.isIdentifier(node)) return node.text;
  if (ts.isPropertyAccessExpression(node)) return node.name.text;
  return ts.isCallExpression(node) ? calleeName(node.expression) : undefined;
};

/** The first name of `a.b.c`, `a`, or of a call to it. */
const ownerName = (node: ts.Expression): string | undefined => {
  if (ts.isIdentifier(node)) return node.text;
  return ts.isPropertyAccessExpression(node) || ts.isCallExpression(node)
    ? ownerName(node.expression)
    : undefined;
};

const unwrap = (node: ts.Expression): ts.Expression =>
  ts.isAsExpression(node) ||
  ts.isSatisfiesExpression(node) ||
  ts.isParenthesizedExpression(node) ||
  ts.isNonNullExpression(node)
    ? unwrap(node.expression)
    : node;

/** The text a node stands for, with `${}` for every part only known at run time. */
const makeTextReader = (source: ts.SourceFile, shared: ReadonlyMap<string, string | undefined>) => {
  const constants = new Map<string, ts.Expression>();
  for (const statement of source.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const { name, initializer } of statement.declarationList.declarations) {
      if (ts.isIdentifier(name) && initializer) constants.set(name.text, initializer);
    }
  }
  const read = (node: ts.Node | undefined, depth = 0): string | undefined => {
    if (!node || depth > 4) return undefined;
    if (ts.isStringLiteralLike(node)) return clean(node.text);
    if (ts.isTemplateExpression(node)) {
      return clean(
        node.head.text + node.templateSpans.map((span) => "${}" + span.literal.text).join(""),
      );
    }
    if (ts.isTaggedTemplateExpression(node)) return read(node.template, depth);
    if (ts.isIdentifier(node)) {
      return constants.has(node.text)
        ? read(constants.get(node.text), depth + 1)
        : shared.get(node.text);
    }
    if (ts.isCallExpression(node)) {
      const callee = calleeName(node.expression) ?? "";
      // `ProviderDriverKind.make("codex")` stands for its text as well.
      return TEXT_TAGS.has(callee) || callee === "make"
        ? read(node.arguments[0], depth)
        : undefined;
    }
    const inner = ts.isExpression(node) ? unwrap(node) : node;
    return inner === node ? undefined : read(inner, depth);
  };
  return read;
};

/** Members of a union type, a constant list or an object, plus the names of those it includes. */
interface Options {
  readonly texts: Set<string>;
  readonly includes: Set<string>;
}

const optionsOfType = (type: ts.TypeNode, found: Options): void => {
  if (ts.isUnionTypeNode(type)) for (const member of type.types) optionsOfType(member, found);
  else if (ts.isParenthesizedTypeNode(type)) optionsOfType(type.type, found);
  else if (ts.isLiteralTypeNode(type) && ts.isStringLiteral(type.literal)) {
    found.texts.add(type.literal.text);
  } else if (ts.isTypeReferenceNode(type) && ts.isIdentifier(type.typeName)) {
    found.includes.add(type.typeName.text);
  }
};

const optionsOfList = (node: ts.Expression | undefined, found: Options): void => {
  const list = node && unwrap(node);
  if (!list || !ts.isArrayLiteralExpression(list)) return;
  for (const element of list.elements) {
    if (ts.isStringLiteralLike(element)) found.texts.add(element.text);
    else if (ts.isSpreadElement(element) && ts.isIdentifier(element.expression)) {
      found.includes.add(element.expression.text);
    }
  }
};

/** The keys of an object, also behind `...SCREENS` and `...(__DEV__ ? { Gallery: … } : {})`. */
const keysOfObject = (node: ts.Expression, found: Options): void => {
  const value = unwrap(node);
  if (ts.isIdentifier(value)) found.includes.add(value.text);
  else if (ts.isConditionalExpression(value)) {
    keysOfObject(value.whenTrue, found);
    keysOfObject(value.whenFalse, found);
  } else if (ts.isObjectLiteralExpression(value)) {
    for (const property of value.properties) {
      if (ts.isSpreadAssignment(property)) keysOfObject(property.expression, found);
      else {
        const name = nameOf(property.name);
        if (name !== undefined) found.texts.add(name);
      }
    }
  }
};

const membersOf = (
  lists: ReadonlyMap<string, Options>,
  name: string,
  seen = new Set<string>(),
): Set<string> => {
  const list = lists.get(name);
  if (!list || seen.has(name)) return new Set();
  seen.add(name);
  const texts = new Set(list.texts);
  for (const include of list.includes) {
    for (const text of membersOf(lists, include, seen)) texts.add(text);
  }
  return texts;
};

export const scanSource = Effect.fn("sourceScan.scanSource")(function* (options: {
  readonly root: string;
  readonly files: ReadonlyArray<string>;
  /** Names whose readers matter: settings, switches, capabilities, commands. */
  readonly wanted: ReadonlySet<string>;
  readonly capabilities: ReadonlySet<string>;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const contents = yield* Effect.forEach(
    options.files.filter(isSource),
    (file) =>
      fs.readFileString(path.join(options.root, file)).pipe(
        Effect.map((text) => ({ file, text })),
        // Deleted in the working tree but still in the index.
        Effect.orElseSucceed(() => ({ file, text: "" })),
      ),
    { concurrency: 64 },
  );

  const sections: Sections = {};
  const services = new Set<string>();
  const places = new Map<string, Places>();
  const mentions = new Map<string, number>();
  const lists = new Map<string, Options>();
  const objects = new Map<string, Options>();
  const screens: Array<{ file: string; found: Options }> = [];
  /** Functions that build a provider's text operations: their keys and the functions they call. */
  const builders = new Map<string, { keys: Map<string, boolean>; calls: Set<string> }>();
  const textOperations = new Set<string>();
  const drivers: Array<{ file: string; name: string; calls: Set<string> }> = [];
  const constants = new Map<string, string>();
  /** Undefined where two files give the same name another text. */
  const shared = new Map<string, string | undefined>();
  const wanted = new Set(options.wanted);

  let current = "";
  const entry = (section: string, name: string): Entry => {
    const entries = (sections[section] ??= Object.create(null) as Section);
    return (entries[name] ??= { at: current });
  };
  const count = (section: string, name: string) => {
    const found = entry(section, name);
    found.count = (found.count ?? 0) + 1;
  };
  const item = (section: string, name: string, value: string) => {
    const items = (entry(section, name).items ??= []);
    if (!items.includes(value)) items.push(value);
  };

  const parse = (file: string, text: string) =>
    ts.createSourceFile(
      file,
      text,
      ts.ScriptTarget.Latest,
      false,
      file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
    );

  // The members of these interfaces are wanted names themselves, so they have to be known first.
  for (const { file, text } of contents) {
    current = file;
    if (TEST.test(file)) continue;
    for (const [, name, value] of text.matchAll(SHARED_TEXT)) {
      shared.set(name!, !shared.has(name!) || shared.get(name!) === value ? value : undefined);
    }
    if (!/interface \w*(DesktopBridge|DesktopSettings|Preferences)\b/.test(text)) continue;
    for (const statement of parse(file, text).statements) {
      if (!ts.isInterfaceDeclaration(statement)) continue;
      const section = MEMBER_SECTIONS.find(([name]) => name.test(statement.name.text))?.[1];
      if (!section) continue;
      for (const member of statement.members) {
        const name = nameOf(member.name);
        if (!name) continue;
        entry(section, section === "deviceSettings" ? `${workspaceOf(file)} ${name}` : name);
        wanted.add(name);
      }
    }
  }

  for (const { file, text } of contents) {
    current = file;
    if (text === "") continue;
    if (file.endsWith(".css")) {
      if (CLIENT.test(file)) scanStyles(text, (name) => entry("styles", name));
      continue;
    }
    const source = parse(file, text);
    const read = makeTextReader(source, shared);
    if (TEST.test(file)) {
      scanTests(source, read, (title) => count("tests", title));
      continue;
    }
    const workspace = workspaceOf(file);
    const client = CLIENT.test(file);
    const hasMenus = client && MENU_FILE.test(text);
    const definition = isDefinition(file);
    const writesText = !client && TEXT_GENERATION.test(text);

    for (const statement of source.statements) {
      if (ts.isImportDeclaration(statement)) continue;
      if (ts.isExportDeclaration(statement)) {
        const { exportClause } = statement;
        if (!exportClause || !ts.isNamedExports(exportClause)) continue;
        // `export { New as Old }` keeps the old name for its importers.
        for (const { name, propertyName } of exportClause.elements) {
          if (!propertyName) continue;
          item("declarations", name.text, workspace);
          mentions.set(name.text, (mentions.get(name.text) ?? 0) + 1);
        }
        continue;
      }
      const names = declaredNames(statement);
      const declaration = names[0] ?? "(module)";
      for (const name of names) item("declarations", name, workspace);

      if (ts.isTypeAliasDeclaration(statement)) {
        const found: Options = { texts: new Set(), includes: new Set() };
        optionsOfType(statement.type, found);
        if (found.texts.size + found.includes.size > 1) lists.set(declaration, found);
        if (client && declaration.endsWith("Routes") && ts.isTypeLiteralNode(statement.type)) {
          for (const member of statement.type.members) {
            const name = nameOf(member.name);
            if (name) entry("routes", `${workspace} ${name}`);
          }
        }
      } else if (ts.isVariableStatement(statement)) {
        for (const { name, initializer } of statement.declarationList.declarations) {
          const found: Options = { texts: new Set(), includes: new Set() };
          optionsOfList(initializer, found);
          if (!ts.isIdentifier(name)) continue;
          if (client && initializer && ts.isObjectLiteralExpression(unwrap(initializer))) {
            const keys: Options = { texts: new Set(), includes: new Set() };
            keysOfObject(initializer, keys);
            objects.set(name.text, keys);
          }
          if (found.texts.size + found.includes.size > 0) lists.set(name.text, found);
          if (name.text.endsWith("_KIND")) constants.set(name.text, read(initializer) ?? "");
        }
      }

      const builder = { keys: new Map<string, boolean>(), calls: new Set<string>() };
      const surface = isSettingsSurface(file, declaration);
      const place = `${workspace} ${declaration}`;
      const use = (name: string) => {
        if (definition || !wanted.has(name)) return;
        let found = places.get(name);
        if (!found) places.set(name, (found = { readers: new Set(), pages: new Set() }));
        (surface ? found.pages : found.readers).add(place);
      };

      const visitClientObject = (properties: ReadonlyMap<string, ts.Node>) => {
        const kind = read(properties.get("kind"));
        if ((kind === "action" || kind === "submenu") && properties.has("value")) {
          const value = read(properties.get("value"));
          if (value) count("palette", `${workspace} ${value}`);
        }
        const target = read(properties.get("to"));
        const id = read(properties.get("id"));
        if (target?.startsWith("/settings/") && id) {
          const title = read(properties.get("title")) ?? "";
          entry("settingsSearch", id).value = `${target} ${title}`.trim();
        } else if (hasMenus && id && (properties.has("label") || properties.has("title"))) {
          count("menus", `${workspace} ${id}`);
        }
        const screenObject = properties.get("screens");
        if (screenObject && ts.isObjectLiteralExpression(screenObject)) {
          const found: Options = { texts: new Set(), includes: new Set() };
          keysOfObject(screenObject, found);
          screens.push({ file, found });
        }
        // A deep link: `linking: "settings/apps"` or `linking: { path, alias: […] }`.
        const links = (node: ts.Node): void => {
          const link = read(node);
          if (link === undefined) ts.forEachChild(node, links);
          else entry("routes", `${workspace} /${link}`);
        };
        const linking = properties.get("linking");
        if (linking) links(linking);
      };

      const visitCapabilities = (node: ts.ObjectLiteralExpression) => {
        for (const property of node.properties) {
          if (ts.isSpreadAssignment(property)) {
            // `...(supported ? { name: true } : {})`
            const inner = (child: ts.Node): void => {
              if (ts.isObjectLiteralExpression(child)) visitCapabilities(child);
              else ts.forEachChild(child, inner);
            };
            inner(property.expression);
            continue;
          }
          const name = nameOf(property.name);
          if (!name || !options.capabilities.has(name)) continue;
          entry("capabilities", name).value = ts.isPropertyAssignment(property)
            ? clean(property.initializer.getText(source))
            : name;
        }
      };

      const visitObject = (node: ts.ObjectLiteralExpression) => {
        const properties = new Map<string, ts.Node>();
        for (const property of node.properties) {
          const name = nameOf(property.name);
          if (name === undefined) continue;
          properties.set(name, ts.isPropertyAssignment(property) ? property.initializer : property);
        }
        if (client) visitClientObject(properties);
        else if (workspace === "server") {
          const names = [...properties.keys()].filter((name) => options.capabilities.has(name));
          if (names.length > 2) visitCapabilities(node);
        }
        if (writesText) {
          const operation = read(properties.get("operation"));
          if (operation && TEXT_GENERATION.test(file)) textOperations.add(operation);
          for (const [name, value] of properties) {
            builder.keys.set(name, /nsupported/.test(value.getText(source)));
          }
        }
        const generator = properties.get("textGeneration");
        const driver = properties.get("driverKind");
        if (generator && driver && properties.has("instanceId")) {
          // A constant such as `unsupportedTextGeneration`; calls are visited after this object.
          if (ts.isIdentifier(generator)) builder.calls.add(generator.text);
          drivers.push({
            file,
            name: read(driver) ?? driver.getText(source),
            calls: builder.calls,
          });
        }
      };

      const visitCall = (node: ts.CallExpression) => {
        const callee = calleeName(node.expression) ?? "";
        const owner = ts.isPropertyAccessExpression(node.expression)
          ? ownerName(node.expression.expression)
          : undefined;
        const [first, second] = node.arguments;
        builder.calls.add(callee);
        if (callee === "createFileRoute" || callee === "createRootRoute") {
          entry("routes", `${workspace} ${read(first) ?? "/"}`);
        } else if (owner === "HttpRouter" && (callee === "add" || callee === "route")) {
          const method = read(first);
          if (method && HTTP_METHODS.has(method) && second) {
            entry("httpRoutes", `${method} ${read(second) ?? clean(second.getText(source))}`);
          }
        } else if (owner === "HttpApiEndpoint" && second) {
          const route = read(second);
          if (route) entry("httpRoutes", `${callee.toUpperCase()} ${route}`);
        } else if (workspace === "server" && owner === "Command" && callee === "make") {
          const name = read(first);
          if (name) entry("cli", name);
        } else if (workspace === "server" && owner === "Flag" && FLAG_KIND.test(callee)) {
          const name = read(first);
          if (name) entry("cli", `--${name}`);
        } else if (callee === "Service" && ts.isCallExpression(node.expression)) {
          // `class X extends Context.Service<X, …>()("key")`
          const key = read(first);
          if (key) services.add(key);
        }
        if (client && TEXT_TAGS.has(callee)) {
          const label = read(first);
          if (label) item("texts", label, workspace);
        }
      };

      const visitText = (text: string) => {
        use(text);
        if (ENVIRONMENT_NAME.test(text)) entry("environment", text);
        else if (/^t3code[:.][\w:.-]+$/.test(text)) item("storageKeys", text, workspace);
        else if (workspace === "desktop" && /^desktop:[\w:-]+$/.test(text)) {
          entry("desktopChannels", text);
        }
      };

      const visit = (node: ts.Node): void => {
        if (ts.isIdentifier(node)) {
          mentions.set(node.text, (mentions.get(node.text) ?? 0) + 1);
          if (ENVIRONMENT_NAME.test(node.text)) entry("environment", node.text);
          return;
        }
        // `Pick<Settings, "name">` names a setting without reading it.
        if (ts.isTypeNode(node) && !ts.isExpressionWithTypeArguments(node)) {
          ts.forEachChild(node, visit);
          return;
        }
        if (ts.isPropertyAccessExpression(node)) {
          use(node.name.text);
          // `ArchiveJobs.layer`: a background worker nobody builds any more compiles without a word.
          if (/^layer(?![a-z])/.test(node.name.text) && ts.isIdentifier(node.expression)) {
            entry("layers", `${workspace} ${node.expression.text}.${node.name.text}`);
          }
        } else if (ts.isBindingElement(node)) {
          const name =
            nameOf(node.propertyName) ?? (ts.isIdentifier(node.name) ? node.name.text : "");
          if (!node.dotDotDotToken) use(name);
        } else if (ts.isStringLiteralLike(node)) visitText(node.text);
        else if (ts.isJsxText(node)) {
          const label = clean(node.text);
          if (client && /\p{L}{2}/u.test(label)) item("texts", label, workspace);
        } else if (ts.isTaggedTemplateExpression(node)) {
          if (client && TEXT_TAGS.has(calleeName(node.tag) ?? "")) {
            item("texts", read(node.template) ?? "", workspace);
          }
        } else if (ts.isJsxAttribute(node)) {
          const { initializer } = node;
          if (client && initializer && TEXT_ATTRIBUTES.has(nameOf(node.name) ?? "")) {
            if (ts.isStringLiteral(initializer)) item("texts", clean(initializer.text), workspace);
          }
        } else if (ts.isObjectLiteralExpression(node)) visitObject(node);
        else if (ts.isCallExpression(node)) visitCall(node);
        ts.forEachChild(node, visit);
      };
      visit(statement);
      if (writesText) {
        const scope = TEXT_GENERATION.test(file) ? "" : `${file} `;
        for (const name of names) builders.set(scope + name, builder);
      }
    }
  }

  // Only screens a navigator really includes: their objects may be declared in other files.
  for (const { file, found } of screens) {
    current = file;
    const names = [
      ...found.texts,
      ...[...found.includes].flatMap((n) => [...membersOf(objects, n)]),
    ];
    for (const name of names) entry("routes", `${workspaceOf(file)} ${name}`);
  }

  current = "";
  for (const name of lists.keys()) {
    const texts = membersOf(lists, name);
    if (texts.size > 1) entry("options", name).items = [...texts].sort();
  }
  for (const kind of membersOf(lists, "RIGHT_PANEL_KINDS")) entry("rightPanels", kind);

  const operationsOf = (name: string, seen: Set<string>, file = ""): Map<string, boolean> => {
    const found = new Map<string, boolean>();
    const builder = builders.get(`${file} ${name}`) ?? builders.get(name);
    if (!builder || seen.has(name)) return found;
    seen.add(name);
    for (const call of builder.calls) {
      for (const [operation, unsupported] of operationsOf(call, seen)) {
        found.set(operation, unsupported);
      }
    }
    for (const [key, unsupported] of builder.keys) {
      if (textOperations.has(key)) found.set(key, unsupported || /unsupported/i.test(name));
    }
    return found;
  };
  for (const driver of drivers) {
    const name = constants.get(driver.name) || driver.name;
    const { calls } = driver;
    entry("textOperations", name).items ??= [];
    // Only by these names: `make` and the like exist in many files.
    for (const call of [...calls].filter((called) => /textGeneration|unsupported/i.test(called))) {
      for (const [operation, unsupported] of operationsOf(call, new Set(), driver.file)) {
        item("textOperations", name, unsupported ? `${operation} (unsupported)` : operation);
      }
    }
  }
  for (const [name, found] of Object.entries(sections.declarations ?? {})) {
    found.uses = (mentions.get(name) ?? 0) - 1;
  }
  return {
    sections,
    places: places as ReadonlyMap<string, Places>,
    services: services as ReadonlySet<string>,
  };
});

function scanStyles(text: string, add: (name: string) => void) {
  for (const [, kind, name] of text.matchAll(/@(keyframes|utility|custom-variant)\s+([\w-]+)/g)) {
    add(`@${kind} ${name}`);
  }
  for (const [name] of text.matchAll(/(?<=[\s{;])--[\w-]+(?=\s*:)/g)) add(name);
  for (const [name] of text.matchAll(/\[data-[\w-]+(?:[~|^$*]?=(?:"[^"]*"|'[^']*'|[\w-]+))?\]/g)) {
    add(name.replaceAll("'", '"'));
  }
  for (const [name] of text.matchAll(/\.[a-zA-Z][\w-]*(?=[^{};]*\{)/g)) add(name);
}

function scanTests(
  source: ts.SourceFile,
  read: (node: ts.Node | undefined) => string | undefined,
  add: (title: string) => void,
) {
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && node.arguments.length > 1) {
      const callee = calleeName(node.expression);
      const root = ownerName(node.expression);
      // `it.layer(…)("name", …)` opens a suite.
      if ((root === "it" || root === "test") && callee !== "layer") {
        const title = read(node.arguments[0]);
        if (title) add(title);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
}
