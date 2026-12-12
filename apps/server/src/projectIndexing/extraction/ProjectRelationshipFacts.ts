// @effect-diagnostics nodeBuiltinImport:off -- Paths in reports are matched only against admitted index entries.
import * as NodePath from "node:path";
import type { Node as CompilerNode } from "@typescript/typescript6";
import type { ProjectIntelligenceRelation } from "@t3tools/contracts";

import { createFileBackedRequire } from "../../process/fileBackedModules.ts";
import { redactKnowledgeGraphEvidenceExcerpt } from "../../knowledge-graph/extraction/KnowledgeGraphSecretRedaction.ts";

interface Anchor {
  name: string;
  line: number;
  excerpt: string;
}

interface Reference extends Anchor {
  kind: ProjectIntelligenceRelation;
  category?: "state" | "rpc" | "storage" | "event" | "permission" | "dependency" | "architecture";
  inferred?: boolean;
}

export interface SourceFacts {
  references: Reference[];
  styles: Anchor[];
  coverage: Anchor[];
  imports: Map<string, { name: string; specifier: string }>;
  rpcBindings?: Array<{
    method: string;
    line: number;
    alias?: string;
    permission?: string;
    handler?: true;
  }>;
  route?: string;
  routeLine?: number;
  manifest?: string;
  summary?: string;
  truncated?: boolean;
  problem?: string;
}

const requireForCompiler = createFileBackedRequire(import.meta.url);
const MAX_REFERENCES = 2048;
const MAX_LINE = 2048;

function coverageReport(cwd: string, file: string, source: string, facts: SourceFacts) {
  const record = (name: string, lines: number, hit: number, line: number) => {
    const relative = (NodePath.isAbsolute(name) ? NodePath.relative(cwd, name) : name)
      .replaceAll("\\", "/")
      .replace(/^\.\//u, "");
    if (
      !relative ||
      !Number.isSafeInteger(lines) ||
      !Number.isSafeInteger(hit) ||
      hit < 0 ||
      lines < hit
    )
      return;
    if (facts.coverage.length === MAX_REFERENCES) {
      facts.truncated = true;
      return;
    }
    facts.coverage.push({ name: relative, line, excerpt: `${hit}/${lines} lines covered` });
  };
  if (file.endsWith(".json")) {
    try {
      const report: unknown = JSON.parse(source);
      if (!report || typeof report !== "object") throw new Error();
      for (const [name, value] of Object.entries(report)) {
        if (name === "total" || !value || typeof value !== "object") continue;
        if (
          "lines" in value &&
          value.lines &&
          typeof value.lines === "object" &&
          "total" in value.lines &&
          "covered" in value.lines
        )
          record(name, Number(value.lines.total), Number(value.lines.covered), 1);
        else if (
          "statementMap" in value &&
          "s" in value &&
          value.s &&
          typeof value.s === "object" &&
          value.statementMap &&
          typeof value.statementMap === "object"
        ) {
          const counts = new Map<number, number>();
          const statements = new Map(Object.entries(value.statementMap));
          for (const [id, count] of Object.entries(value.s)) {
            const point = statements.get(id);
            if (
              !point ||
              typeof point !== "object" ||
              !("start" in point) ||
              !point.start ||
              typeof point.start !== "object" ||
              !("line" in point.start)
            )
              continue;
            const at = Number(point.start.line);
            if (Number.isSafeInteger(at))
              counts.set(at, Math.max(counts.get(at) ?? 0, Number(count)));
          }
          record(name, counts.size, [...counts.values()].filter((count) => count > 0).length, 1);
        }
      }
    } catch {
      facts.problem = "Invalid coverage JSON.";
    }
  } else {
    let name = "";
    let line = 1;
    let hit = 0;
    let total = 0;
    const finish = () => {
      if (name) record(name, total, hit, line);
      name = "";
      hit = 0;
      total = 0;
    };
    for (const [i, row] of source.split(/\r?\n/u).entries()) {
      if (row.startsWith("SF:")) {
        finish();
        name = row.slice(3).trim();
        line = i + 1;
      }
      if (row.startsWith("DA:")) {
        total++;
        if (Number(row.split(",")[1]) > 0) hit++;
      }
      if (row === "end_of_record") finish();
      if (file.endsWith(".xml"))
        for (const match of row.matchAll(
          /<class\s[^>]*?filename=["']([^"']+)["'][^>]*>|<\/class>|<line\s[^>]*?hits=["'](\d+)["'][^>]*>/gu,
        )) {
          if (match[1]) {
            finish();
            name = match[1];
            line = i + 1;
          } else if (match[2]) {
            total++;
            if (Number(match[2]) > 0) hit++;
          } else finish();
        }
    }
    finish();
  }
  if (!facts.coverage.length) facts.problem = "No recognised line coverage records.";
}

function frameworkFacts(
  file: string,
  source: string,
  facts: SourceFacts,
  add: (
    kind: Reference["kind"],
    name: string,
    line: number,
    category?: Reference["category"],
    inferred?: boolean,
  ) => void,
) {
  const ts: typeof import("@typescript/typescript6") =
    requireForCompiler("@typescript/typescript6");
  const tree = ts.createSourceFile(
    file,
    source,
    ts.ScriptTarget.Latest,
    false,
    /\.[jt]sx$/iu.test(file)
      ? ts.ScriptKind.TSX
      : /\.[cm]?js$/iu.test(file)
        ? ts.ScriptKind.JS
        : ts.ScriptKind.TS,
  );
  const at = (node: CompilerNode) =>
    tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1;
  const nameOf = (node: CompilerNode | undefined) =>
    node && (ts.isIdentifier(node) || ts.isStringLiteralLike(node))
      ? node.text
      : node && ts.isPropertyAccessExpression(node)
        ? node.name.text
        : undefined;
  const setters = new Map<string, string>();
  const rpcMethod = (node: CompilerNode) =>
    ts.isPropertyAccessExpression(node) && nameOf(node.expression) === "WS_METHODS"
      ? node.name.text
      : undefined;
  const visit = (node: CompilerNode) => {
    if (facts.references.length >= MAX_REFERENCES) {
      facts.truncated = true;
      return;
    }
    if (ts.isImportDeclaration(node) && ts.isStringLiteralLike(node.moduleSpecifier)) {
      const specifier = node.moduleSpecifier.text;
      const clause = node.importClause;
      if (clause?.name) facts.imports.set(clause.name.text, { name: "default", specifier });
      if (clause?.namedBindings && ts.isNamedImports(clause.namedBindings))
        for (const binding of clause.namedBindings.elements)
          facts.imports.set(binding.name.text, {
            name: binding.propertyName?.text ?? binding.name.text,
            specifier,
          });
    }
    if (ts.isHeritageClause(node)) {
      for (const parent of node.types) {
        const name = nameOf(parent.expression);
        if (name)
          add(
            node.token === ts.SyntaxKind.ImplementsKeyword ? "implements" : "extends",
            name,
            at(parent),
          );
      }
    }
    if (ts.isPropertyAssignment(node)) {
      const { name, initializer } = node;
      if (ts.isComputedPropertyName(name)) {
        const method = rpcMethod(name.expression);
        const permission = nameOf(initializer);
        if (method && (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer))) {
          (facts.rpcBindings ??= []).push({ method, line: at(name), handler: true });
        } else if (method && permission && /Scope$/u.test(permission)) {
          (facts.rpcBindings ??= []).push({ method, line: at(name), permission });
        }
      } else if (
        ts.isCallExpression(initializer) &&
        /^createEnvironmentRpc/u.test(nameOf(initializer.expression) ?? "")
      ) {
        const alias = nameOf(name);
        for (const argument of initializer.arguments) {
          if (!alias || !ts.isObjectLiteralExpression(argument)) continue;
          for (const prop of argument.properties) {
            if (!ts.isPropertyAssignment(prop) || nameOf(prop.name) !== "tag") continue;
            const method = rpcMethod(prop.initializer);
            if (method) (facts.rpcBindings ??= []).push({ method, line: at(prop), alias });
          }
        }
      }
    }
    if (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) {
      const component = nameOf(node.tagName);
      if (component && /^[A-Z]/u.test(component)) add("renders", component, at(node));
      for (const attr of node.attributes.properties) {
        if (!ts.isJsxAttribute(attr)) continue;
        const key = attr.name.getText(tree);
        const value = attr.initializer;
        if (key.startsWith("data-")) add("styled-by", key, at(attr));
        if (key === "className" && value) {
          const literals = (child: CompilerNode) => {
            if (ts.isStringLiteralLike(child))
              for (const word of child.text.split(/\s+/u)) add("styled-by", "." + word, at(child));
            else ts.forEachChild(child, literals);
          };
          literals(value);
        }
        if (/^on[A-Z]/u.test(key) && value && ts.isJsxExpression(value)) {
          const handler = nameOf(value.expression);
          add("handles-event", handler ?? key, at(attr), "event");
        }
      }
    }
    if (
      ts.isVariableDeclaration(node) &&
      ts.isArrayBindingPattern(node.name) &&
      node.initializer &&
      ts.isCallExpression(node.initializer) &&
      ["useState", "useReducer"].includes(nameOf(node.initializer.expression) ?? "")
    ) {
      const [read, write] = node.name.elements;
      const name = read && ts.isBindingElement(read) ? nameOf(read.name) : undefined;
      const setter = write && ts.isBindingElement(write) ? nameOf(write.name) : undefined;
      if (name) {
        add("reads-state", name, at(node), "state");
        if (setter) setters.set(setter, name);
      }
    }
    if (ts.isCallExpression(node)) {
      const callee = nameOf(node.expression);
      const arg = nameOf(node.arguments[0]);
      const owner = ts.isPropertyAccessExpression(node.expression)
        ? nameOf(node.expression.expression)
        : undefined;
      if (callee) {
        const setter = setters.get(callee);
        if (setter) add("writes-state", setter, at(node), "state");
        if (/^use\w*Store$/u.test(callee)) add("reads-state", callee, at(node), "state");
        if (
          arg &&
          ["useAtomValue", "useAtom", "useSelector", "useSyncExternalStore"].includes(callee)
        )
          add("reads-state", arg, at(node), "state");
        if (arg && ["useAtomSet", "useSetAtom", "dispatch", "setState"].includes(callee))
          add("writes-state", arg, at(node), "state");
        if (owner && ["getState", "setState"].includes(callee))
          add(callee === "getState" ? "reads-state" : "writes-state", owner, at(node), "state");
        if (
          arg &&
          [
            "useAtomCommand",
            "useOrchestrationCommand",
            "requestGuarded",
            "request",
            "rpc",
            "invoke",
            "subscribe",
          ].includes(callee)
        )
          add("invokes-rpc", arg, at(node), "rpc", true);
        if (owner && /^(?:rpc|rpcClient)$/iu.test(owner))
          add("invokes-rpc", callee, at(node), "rpc");
        const permission = callee === "useEnvironmentScope" ? nameOf(node.arguments[1]) : arg;
        if (
          permission &&
          [
            "useEnvironmentScope",
            "requireScope",
            "hasPermission",
            "requirePermission",
            "permissionAtom",
          ].includes(callee)
        )
          add("guarded-by", permission, at(node), "permission");
        if (arg && ["addEventListener", "on", "once"].includes(callee))
          add("handles-event", arg, at(node), "event");
        if (owner && ["localStorage", "sessionStorage"].includes(owner) && callee === "setItem")
          add("persists-to", owner, at(node), "storage");
      }
    }
    const method = rpcMethod(node);
    if (method) add("relates-to", method, at(node), "rpc");
    ts.forEachChild(node, visit);
  };
  visit(tree);
}

export function extractSourceFacts(
  file: string,
  source: string | null,
  kind: string,
  cwd: string,
): SourceFacts {
  const facts: SourceFacts = { references: [], styles: [], coverage: [], imports: new Map() };
  if (source === null) return { ...facts, truncated: true };
  if (kind === "coverage") {
    coverageReport(cwd, file, source, facts);
    return facts;
  }
  const lines = redactKnowledgeGraphEvidenceExcerpt(source).split(/\r?\n/u);
  const excerpt = (i: number) => lines[i - 1]?.trim().slice(0, 320) ?? "";
  const add = (
    relation: Reference["kind"],
    name: string,
    line: number,
    category?: Reference["category"],
    inferred = false,
  ) => {
    if (
      !name ||
      name.length > 256 ||
      /[\p{Cc}]/u.test(name) ||
      redactKnowledgeGraphEvidenceExcerpt(name) !== name ||
      name.includes("[REDACTED")
    )
      return;
    if (facts.references.length >= MAX_REFERENCES) {
      facts.truncated = true;
      return;
    }
    facts.references.push({
      kind: relation,
      name,
      line,
      excerpt: excerpt(line),
      ...(category ? { category } : {}),
      inferred,
    });
  };
  if (kind === "documentation" || kind === "rule") {
    facts.summary =
      lines
        .find((line) => line.trim() && !line.startsWith("---"))
        ?.replace(/^#+\s*/u, "")
        .slice(0, 240) ?? "";
    for (const [index, line] of lines.entries())
      for (const m of line.slice(0, MAX_LINE).matchAll(/\]\(([^)#\s]+)|`([\w./-]+)`/gu)) {
        const target = m[1] ?? m[2];
        if (target && !target.includes("://")) add("documents", target, index + 1);
      }
    return facts;
  }
  if (/\.(?:css|scss|less|sass)$/iu.test(file)) {
    for (const [index, line] of lines.entries()) {
      const selectors = line.split("{", 1)[0]!.slice(0, MAX_LINE);
      if (!/[{,]|^\s*[.#[]/u.test(line)) continue;
      for (const match of selectors.matchAll(/\bdata-[\w-]+|\.[A-Za-z_][\w-]*/gu)) {
        if (facts.styles.length >= MAX_REFERENCES) {
          facts.truncated = true;
          return facts;
        }
        facts.styles.push({ name: match[0], line: index + 1, excerpt: excerpt(index + 1) });
      }
    }
    return facts;
  }
  const name = NodePath.basename(file);
  if (name === "package.json") {
    try {
      const manifest: unknown = JSON.parse(source);
      if (manifest && typeof manifest === "object") {
        const locations = new Map<string, number>();
        for (const [index, line] of lines.entries()) {
          for (const match of line.matchAll(/"([^"\\]{1,256})"\s*:/gu))
            if (!locations.has(match[1]!)) locations.set(match[1]!, index + 1);
        }
        facts.manifest =
          "name" in manifest && typeof manifest.name === "string" ? manifest.name : file;
        for (const [field, record] of Object.entries(manifest)) {
          if (!record || typeof record !== "object") continue;
          if (
            [
              "dependencies",
              "devDependencies",
              "peerDependencies",
              "optionalDependencies",
            ].includes(field)
          )
            for (const dependency of Object.keys(record))
              add("depends-on", dependency, locations.get(dependency) ?? 1, "dependency");
          if (field === "scripts")
            for (const script of Object.keys(record)) {
              if (/^(?:test|build|lint|check|typecheck|verify)\b/u.test(script))
                add("uses", script, locations.get(script) ?? 1, "architecture");
            }
        }
      }
    } catch {
      facts.problem = "Invalid package manifest.";
    }
    return facts;
  }
  if (
    /(?:\.csproj|^pom\.xml|^go\.mod|^Cargo\.toml|^pyproject\.toml|^build\.gradle(?:\.kts)?)$/iu.test(
      name,
    )
  )
    facts.manifest = name;
  if (
    /\.[cm]?[jt]sx?$/iu.test(file) &&
    /[<(]|\b(?:extends|implements|WS_METHODS)\b/u.test(source)
  ) {
    try {
      frameworkFacts(file, source, facts, add);
    } catch {
      facts.problem = "Incomplete TypeScript framework analysis.";
    }
  }
  const razor = /\.(?:cshtml|razor)$/iu.test(file);
  const dotnet = razor || /\.cs$/iu.test(file);
  const inTest = kind === "test";
  for (const [index, original] of lines.entries()) {
    if (facts.references.length >= MAX_REFERENCES) {
      facts.truncated = true;
      break;
    }
    const line = original.trim().slice(0, MAX_LINE);
    if (!line || /^(?:\/\/|\/\*|\*|<!--|@\*)/u.test(line)) continue;
    const at = index + 1;
    if (razor) {
      for (const m of line.matchAll(/<([A-Z][\w.]*)\b/gu))
        add("renders", m[1]!.split(".").at(-1)!, at);
      for (const m of line.matchAll(/\bclass\s*=\s*["']([^"']+)["']/gu))
        for (const css of m[1]!.split(/\s+/u)) add("styled-by", "." + css, at);
      for (const m of line.matchAll(/(?:@on\w+|\bOn[A-Z]\w*)\s*=\s*["']@?([\w.]+)/gu))
        add("handles-event", m[1]!, at, "event");
      const inject = line.match(/^@inject\s+([\w.]+)/u)?.[1];
      if (inject) add("uses", inject, at);
      const inherits = line.match(/^@inherits\s+([\w.]+)/u)?.[1];
      if (inherits) add("extends", inherits, at);
    }
    if (dotnet) {
      const inherited = line.match(
        /\b(?:class|struct|record|interface)\s+\w+(?:<[^>]+>)?\s*:\s*([^{}(]+)/u,
      )?.[1];
      if (inherited)
        for (const type of inherited.split(",")) {
          const target = type.trim().split("<")[0]!.split(".").at(-1)!;
          if (target)
            add(/^I[A-Z]/u.test(target) ? "implements" : "extends", target, at, undefined, true);
        }
      for (const di of line.matchAll(
        /\b(?:Add|TryAdd)(?:Singleton|Scoped|Transient)\s*<\s*([\w.]+)(?:\s*,\s*([\w.]+))?/gu,
      )) {
        add("uses", di[1]!, at);
        if (di[2]) add("uses", di[2], at);
        add("relates-to", "Dependency injection", at, "architecture");
      }
      for (const contract of line.matchAll(/\b(I[A-Z]\w+)\s+\w+\b/gu))
        add("uses", contract[1]!, at, undefined, true);
      for (const match of line.matchAll(/\b(?:DbSet|ToTable)\s*[<(]"?(\w+)/gu))
        add("persists-to", match[1]!, at, "storage", true);
      if (/\b(?:Authorize|RequireAuthorization|AuthorizeAsync)\b/u.test(line))
        add("guarded-by", "Authorization", at, "permission");
    }
    if (/\.java$/u.test(file)) {
      for (const match of line.matchAll(/\b(extends|implements)\s+([\w.]+)/gu))
        add(match[1] === "extends" ? "extends" : "implements", match[2]!, at);
    }
    if (/\.rs$/u.test(file)) {
      const trait = line.match(/\bimpl\s+([\w:]+)\s+for\b/u)?.[1];
      if (trait) add("implements", trait, at);
    }
    if (/\.py$/u.test(file)) {
      const parent = line.match(/^class\s+\w+\s*\(\s*([\w.]+)/u)?.[1];
      if (parent) add("extends", parent, at);
    }
    if (inTest)
      for (const symbol of line.matchAll(/\b([A-Z][\w$]{2,}|[a-z][\w$]{2,})(?=\s*\(|\s*\/?>)/gu))
        add("tested-by", symbol[1]!, at, undefined, true);
    if (facts.manifest)
      for (const m of line.matchAll(/<(?:PackageReference|ProjectReference)\s+Include="([^"]+)"/gu))
        add("depends-on", m[1]!, at, "dependency");
    for (const table of line.matchAll(
      /\b(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM|CREATE\s+TABLE(?:\s+IF\s+NOT\s+EXISTS)?)\s+["`[]?([\w.]+)/giu,
    )) {
      if (
        /\.(?:sql|mjs|js|ts|cs|py|go|rs|java)$/iu.test(file) &&
        (/^[A-Z]/u.test(table[0]) || /\.sql$/u.test(file))
      )
        add("persists-to", table[1]!, at, "storage", true);
    }
    const route = line.match(
      /(?:^@page\s+|\b(?:MapGet|MapPost|MapDelete|MapPut|MapPatch|createFileRoute|createRoute|GetMapping|PostMapping)\s*\(\s*|\bpath\s*[:=]\s*)["'](\/[^"']*)["']/u,
    )?.[1];
    if (route) {
      facts.route ??= route;
      facts.routeLine ??= at;
      add("handles-event", route, at, "event");
    }
    if (
      /\b(?:createEnvironmentRpcCommand|createEnvironmentRpcSubscriptionAtomFamily|Rpc\.make|WS_METHODS\.)/u.test(
        line,
      )
    )
      add("relates-to", "RPC", at, "architecture");
    if (/\b(?:BackgroundService|IHostedService|forkScoped|forkIn|forkParked|Worker)\b/u.test(line))
      add("relates-to", "Background processing", at, "architecture");
    if (
      /(?:^|\b)(?:def main\(|func main\(|fn main\(|static void [Mm]ain\(|createRoot\(|WebApplication\.CreateBuilder\(|app\.listen\()/u.test(
        line,
      )
    )
      add("relates-to", "Application entry points", at, "architecture");
  }
  return facts;
}
