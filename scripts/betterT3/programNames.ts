// Reads names by loading the program itself: contracts, permissions, shortcuts, settings,
// migrations, drivers and the tools the MCP server really registers.
import type * as ContextModule from "effect/Context";
import type * as EffectModule from "effect/Effect";
import type * as LayerModule from "effect/Layer";
import type * as McpProtocol from "effect/ai/McpProtocol";
import type * as McpTest from "effect/ai/McpTest";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import type { Entry, Section, Sections } from "./sourceScan.ts";

type Module = Record<string, unknown>;

class ProgramLoadError extends Schema.TaggedError<ProgramLoadError>()("ProgramLoadError", {
  file: Schema.String,
  cause: Schema.Defect(),
}) {}

/** The parts of effect's schema tree this file reads. */
interface Ast {
  readonly _tag: string;
  readonly literal?: unknown;
  readonly types?: ReadonlyArray<Ast>;
  readonly elements?: ReadonlyArray<Ast>;
  readonly rest?: ReadonlyArray<Ast>;
  readonly typeParameters?: ReadonlyArray<Ast>;
  readonly propertySignatures?: ReadonlyArray<{ readonly name: PropertyKey; readonly type: Ast }>;
  readonly indexSignatures?: ReadonlyArray<{ readonly type: Ast }>;
  readonly thunk?: () => Ast;
}

const isRecord = (value: unknown): value is Record<string, unknown> => Predicate.isObject(value);
const recordOf = (value: unknown) => (isRecord(value) ? value : {});
const listOf = (value: unknown): ReadonlyArray<unknown> => (Array.isArray(value) ? value : []);

const astOf = (value: unknown): Ast | undefined => {
  if (!Predicate.isObjectOrArray(value) && typeof value !== "function") return undefined;
  const ast: unknown = Reflect.get(value, "ast");
  return isRecord(ast) && typeof ast._tag === "string" ? (ast as unknown as Ast) : undefined;
};

const isPlain = (value: unknown): value is Record<string, unknown> =>
  isRecord(value) && Object.getPrototypeOf(value) === Object.prototype;

/** JSON with sorted keys, so two states compare by content. */
const stableJson = (value: unknown): string | undefined =>
  JSON.stringify(value, (_, inner: unknown) =>
    isPlain(inner)
      ? Object.fromEntries(Object.entries(inner).toSorted(([a], [b]) => (a < b ? -1 : 1)))
      : inner,
  );

const tagOf = (ast: Ast): string | undefined => {
  for (const { name, type } of ast.propertySignatures ?? []) {
    if ((name === "_tag" || name === "type" || name === "kind") && type._tag === "Literal") {
      return String(type.literal);
    }
  }
  return undefined;
};

/**
 * Fields, union members and literals of a schema. A part with a name of its own is only referred to,
 * as "field→Name", and described under that name.
 */
const describeSchema = (root: Ast, named: ReadonlyMap<Ast, string>): Array<string> => {
  const found = new Set<string>();
  const visit = (ast: Ast, prefix: string, depth: number): void => {
    const name = named.get(ast);
    if (name !== undefined && ast !== root) {
      found.add(`${prefix}${REFERENCE}${name}`);
      return;
    }
    if (depth > 5) return;
    if (ast._tag === "Literal") found.add(`${prefix}=${String(ast.literal)}`);
    const tag = tagOf(ast);
    const here = tag === undefined ? prefix : `${prefix}<${tag}>`;
    if (tag !== undefined) found.add(here);
    for (const { name, type } of ast.propertySignatures ?? []) {
      const field = `${here}.${String(name)}`;
      found.add(field);
      visit(type, field, depth + 1);
    }
    for (const type of ast.types ?? []) visit(type, prefix, depth);
    for (const type of ast.typeParameters ?? []) visit(type, prefix, depth);
    for (const { type } of ast.indexSignatures ?? []) visit(type, `${here}[]`, depth + 1);
    for (const type of [...(ast.elements ?? []), ...(ast.rest ?? [])]) {
      visit(type, `${prefix}[]`, depth + 1);
    }
    if (ast._tag === "Suspend" && ast.thunk) visit(ast.thunk(), prefix, depth + 1);
  };
  visit(root, "", 0);
  return [...found].sort();
};

/** Fields, types, limits and texts of a JSON schema by path. A union member goes by its constant. */
const describeJsonSchema = (schema: unknown, root: string): Array<string> => {
  const found = new Set<string>();
  const visit = (node: Record<string, unknown>, path: string): void => {
    const { properties, required, items, anyOf, ...rest } = node;
    const fields = Object.entries(recordOf(properties)).map(
      ([name, field]) => [name, recordOf(field)] as const,
    );
    const constant = fields.find(([, field]) => listOf(field.enum).length === 1)?.[1].enum;
    const here = constant === undefined ? path : `${path}<${String(listOf(constant)[0])}>`;
    for (const [name, field] of fields) {
      found.add(`${here}.${name} ${listOf(required).includes(name) ? "required" : "optional"}`);
      visit(field, `${here}.${name}`);
    }
    if (items !== undefined) visit(recordOf(items), `${path}[]`);
    for (const member of listOf(anyOf)) visit(recordOf(member), path);
    for (const [key, value] of Object.entries(rest)) {
      for (const leaf of Array.isArray(value) ? value : [value]) {
        found.add(`${here} ${key}=${stableJson(leaf)}`);
      }
    }
  };
  visit(recordOf(schema), root);
  return [...found].sort();
};

/** Every value inside a settings object with its path. */
const leavesOf = (value: unknown, path = ""): Array<readonly [string, unknown]> =>
  isPlain(value) && Object.keys(value).length > 0
    ? Object.entries(value).flatMap(([key, inner]) =>
        leavesOf(inner, path ? `${path}.${key}` : key),
      )
    : [[path, value]];

/** Constants listed in a section of their own. */
const OWN_SECTION =
  /^(BETTER_T3_FEATURE_REGISTRY|DEFAULT_(CLIENT|SERVER|UNIFIED)_SETTINGS|STATIC_KEYBINDING_COMMANDS)$/;

/** Separates a field from the name of the schema that describes it. */
export const REFERENCE = "→";

/** Sections that say nothing when the contracts do not load, as in a merge with open conflicts. */
const FROM_CONTRACTS = [
  "wire",
  "values",
  "clientSettings",
  "serverSettings",
  "features",
  "capabilities",
];

const lastName = (path: string) => path.split(".").at(-1)!;

export const reasonOf = (cause: unknown) => String(cause).split("\n")[0]!.slice(0, 300);

export interface ProgramNames {
  readonly sections: Sections;
  /** Per section and name, the name to look for in the source to find its readers. */
  readonly readerNames: ReadonlyArray<readonly [section: string, name: string, wanted: string]>;
  readonly capabilities: ReadonlySet<string>;
  readonly unreadable: Record<string, string>;
}

const loader = Effect.fn("programNames.loader")(function* (root: string) {
  const path = yield* Path.Path;
  return (file: string) =>
    path.toFileUrl(path.join(root, file)).pipe(
      Effect.flatMap((url) => Effect.promise(() => import(url.href) as Promise<Module>)),
      Effect.catchCause((cause) => new ProgramLoadError({ file, cause })),
    );
});

export const readProgramNames = Effect.fn("programNames.readProgramNames")(function* (
  root: string,
) {
  const load = yield* loader(root);
  const sections: Sections = {};
  const unreadable: Record<string, string> = {};
  const readerNames: Array<readonly [string, string, string]> = [];
  const capabilities = new Set<string>();
  const add = (section: string, name: string, entry: Entry, wanted?: string) => {
    (sections[section] ??= {})[name] = entry;
    if (wanted !== undefined) readerNames.push([section, name, wanted]);
  };
  /** A part that does not load is reported as unreadable, the other parts still count. */
  const part = <E, R>(names: ReadonlyArray<string>, read: Effect.Effect<void, E, R>) =>
    read.pipe(
      Effect.catchCause((cause) =>
        Effect.sync(() => {
          for (const name of names) unreadable[name] = reasonOf(cause);
        }),
      ),
    );

  const contracts = yield* load("packages/contracts/src/index.ts").pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        for (const name of FROM_CONTRACTS) unreadable[name] = reasonOf(error.cause);
        return {} as Module;
      }),
    ),
  );
  const named = new Map<Ast, string>();
  for (const [name, value] of Object.entries(contracts)) {
    const ast = astOf(value);
    if (ast && !named.has(ast)) named.set(ast, name);
  }

  for (const [name, value] of Object.entries(contracts)) {
    if (OWN_SECTION.test(name)) continue;
    const ast = astOf(value);
    if (ast) add("wire", name, { items: describeSchema(ast, named) });
    else if (Array.isArray(value) || isPlain(value)) {
      const leaves = Array.isArray(value)
        ? value.map((leaf) => ["", leaf] as const)
        : leavesOf(value);
      const items = leaves.flatMap(([path, leaf]) => {
        const text = astOf(leaf) ? undefined : stableJson(leaf);
        return text === undefined ? [path] : [path ? `${path}=${text}` : text];
      });
      if (items.length < 400) add("values", name, { items });
    } else if (typeof value !== "function" && !Predicate.isObject(value)) {
      add("values", name, { value: stableJson(value) ?? "undefined" });
    }
  }
  for (const [section, schema, defaults] of [
    ["clientSettings", "ClientSettingsSchema", "DEFAULT_CLIENT_SETTINGS"],
    ["serverSettings", "ServerSettings", "DEFAULT_SERVER_SETTINGS"],
  ] as const) {
    const known = recordOf(contracts[defaults]);
    for (const field of Object.keys(recordOf(Reflect.get(contracts[schema] ?? {}, "fields")))) {
      if (!(field in known)) add(section, field, { value: "(no default)" }, field);
    }
    for (const [path, value] of leavesOf(known)) {
      add(section, path, { value: stableJson(value) ?? "undefined" }, lastName(path));
    }
  }
  for (const feature of listOf(contracts.BETTER_T3_FEATURE_REGISTRY)) {
    const { id, ...rest } = recordOf(feature);
    if (typeof id !== "string") continue;
    add("features", id, { value: stableJson(rest) ?? "" }, id);
    // The program often reads a switch through the older setting it mirrors.
    for (const mirror of listOf(rest.compatibilityMirrors)) {
      readerNames.push(["features", id, lastName(String(recordOf(mirror).path))]);
    }
  }
  const capabilityFields = Reflect.get(
    contracts.ExecutionEnvironmentCapabilities ?? {},
    "fields",
  ) as unknown;
  for (const name of Object.keys(recordOf(capabilityFields))) capabilities.add(name);

  yield* part(
    ["rpc"],
    Effect.gen(function* () {
      const { RPC_REQUIRED_SCOPES } = yield* load("apps/server/src/auth/RpcAuthorization.ts");
      const scopes = recordOf(RPC_REQUIRED_SCOPES);
      const guarded = recordOf(contracts.CLIENT_GUARDED_RPC_SCOPES);
      const keys = new Map(
        Object.entries(contracts)
          .filter(([name]) => name.endsWith("_METHODS"))
          .flatMap(([, methods]) =>
            Object.entries(recordOf(methods)).map(([key, method]) => [method, key] as const),
          ),
      );
      const group = contracts.WsRpcGroup as { readonly requests: ReadonlyMap<string, object> };
      for (const [method, request] of group.requests) {
        const success: unknown = Reflect.get(request, "successSchema");
        const streamed: unknown =
          Predicate.isObjectOrArray(success) || typeof success === "function"
            ? Reflect.get(success, "success")
            : undefined;
        const items = [
          ["in", astOf(Reflect.get(request, "payloadSchema"))] as const,
          ["out", astOf(streamed) ?? astOf(success)] as const,
        ].flatMap(([side, ast]) =>
          ast ? describeSchema(ast, named).map((item) => side + item) : [],
        );
        const value = `${String(scopes[method] ?? "no scope")}${method in guarded ? ", guarded in clients" : ""}${streamed ? ", stream" : ""}`;
        add("rpc", method, { value, items }, keys.get(method));
      }
    }),
  );
  yield* part(
    ["keybindings"],
    Effect.gen(function* () {
      const { DEFAULT_KEYBINDINGS } = yield* load("packages/shared/src/keybindings.ts");
      for (const command of listOf(contracts.STATIC_KEYBINDING_COMMANDS)) {
        add("keybindings", String(command), { items: [] }, String(command));
      }
      for (const rule of listOf(DEFAULT_KEYBINDINGS)) {
        const { key, command, when } = recordOf(rule);
        const name = String(command);
        if (!sections.keybindings?.[name]) add("keybindings", name, { items: [] }, name);
        sections.keybindings![name]!.items!.push(
          when ? `${String(key)} when ${String(when)}` : String(key),
        );
      }
    }),
  );
  yield* part(
    ["drivers"],
    Effect.gen(function* () {
      const { BUILT_IN_DRIVERS } = yield* load("apps/server/src/provider/builtInDrivers.ts");
      for (const driver of listOf(BUILT_IN_DRIVERS)) {
        const { driverKind, metadata } = recordOf(driver);
        add("drivers", String(driverKind), { value: stableJson(metadata) ?? "" });
      }
    }),
  );
  return { sections, readerNames, capabilities, unreadable } satisfies ProgramNames;
});

/** Both migration ledgers, each read from the file that declares its list. */
export const readMigrations = Effect.fn("programNames.readMigrations")(function* (
  root: string,
  declarations: Section,
) {
  const load = yield* loader(root);
  const migrations: Record<string, Entry> = {};
  for (const [ledger, name] of [
    ["upstream", "migrationManifest"],
    ["fork", "forkMigrationManifest"],
  ] as const) {
    const file = declarations[name]?.at;
    if (file === undefined) continue;
    const manifest = (yield* load(file))[name];
    for (const [id, title] of listOf(manifest) as ReadonlyArray<[number, string]>) {
      migrations[`${ledger} ${title}`] = { value: String(id) };
    }
  }
  return migrations;
});

/** Answers every property and call with itself: enough for services that are only passed on. */
const placeholder: unknown = new Proxy(function () {}, {
  get: (_target, key) =>
    key === "then" ? undefined : key === Symbol.toPrimitive ? () => "" : placeholder,
  apply: () => placeholder,
});

/** Runs a program in the copy of effect it was built with, which need not be this script's. */
const runIn = <A, E>(own: typeof EffectModule, program: EffectModule.Effect<A, E>) =>
  own.runPromiseExit(program);

const CHAT_CAPABILITIES = [
  "preview",
  "orchestration",
  "worktree",
  "device",
  "pull-requests",
  "issues",
  "background-wait",
  "workspace",
  "workspace-write",
  "coordination",
  "deep-plan",
  "deep-plan-tools",
  "vault",
];
const CHAT_SWITCHES = {
  linkedEnvironments: true,
  agentFeedback: "on-request",
  workflows: true,
  threadGroups: true,
  generalSubagentsEnabled: true,
  projectCoordinationEnabled: true,
  projectKnowledgeEnabled: true,
  projectMemoryEnabled: true,
  forge: true,
};

/** Everyone who asks the MCP server for tools, and a chat with one capability or switch less. */
const mcpCallers = (): Record<string, object> => {
  const thread = {
    threadId: "thread",
    providerSessionId: "session",
    providerInstanceId: "provider",
    interactionMode: "default",
  };
  const chat = { thread, capabilities: new Set(CHAT_CAPABILITIES), ...CHAT_SWITCHES };
  const worker = ["workspace", "orchestration", "worktree", "pull-requests", "issues"];
  const outside = { sessionId: "session", label: "client", access: "full-access" };
  return {
    "a chat": chat,
    "Chat mode": { ...chat, thread: { ...thread, interactionMode: "chat" } },
    "Plan mode": { ...chat, thread: { ...thread, interactionMode: "plan" } },
    "a subagent": { ...chat, thread: { ...thread, subagent: true } },
    "a reply": { ...chat, messageReply: {} },
    "a Fetch worker": { ...chat, workspaceOnly: true, capabilities: new Set(worker) },
    "a Deep Plan explorer": {
      ...chat,
      workspaceOnly: true,
      capabilities: new Set([...worker, "deep-plan-chat-read"]),
    },
    "Deep Plan planning": { ...chat, deepPlan: { phase: "planning" } },
    "a Deep Plan review": { ...chat, deepPlan: { phase: "review" } },
    "an outside client": { ...chat, thread: undefined, client: outside },
    "a linked environment": { ...chat, thread: undefined, client: { ...outside, linked: true } },
    ...Object.fromEntries(
      CHAT_CAPABILITIES.map((name) => [
        `a chat without ${name}`,
        { ...chat, capabilities: new Set(CHAT_CAPABILITIES.filter((other) => other !== name)) },
      ]),
    ),
    ...Object.fromEntries(
      Object.entries(CHAT_SWITCHES).map(([name, value]) => [
        `a chat with ${name} off`,
        { ...chat, [name]: value === true ? false : "off" },
      ]),
    ),
  };
};

/**
 * Runs the MCP server's real tool layer with placeholders for the services behind it, because only
 * the running server says which tools exist, what they take and who gets them.
 */
export const readMcpTools = Effect.fn("programNames.readMcpTools")(function* (
  root: string,
  services: ReadonlySet<string>,
) {
  const load = yield* loader(root);
  // The checkout may use another copy of effect than this script, and layers do not mix.
  const library = "apps/server/node_modules/effect/dist";
  const own = (yield* load(`${library}/Effect.js`)) as unknown as typeof EffectModule;
  const Context = (yield* load(`${library}/Context.js`)) as unknown as typeof ContextModule;
  const { makeClient } = (yield* load(`${library}/ai/McpTest.js`)) as unknown as typeof McpTest;
  const { v2025_06_18: protocol } = (yield* load(
    `${library}/ai/McpProtocol.js`,
  )) as unknown as typeof McpProtocol;
  const { layerTools } = (yield* load("apps/server/src/mcp/McpHttpServer.ts")) as {
    readonly layerTools: LayerModule.Layer<never>;
  };

  const callers = Object.entries(mcpCallers());
  let caller: object = {};
  const known = new Map<string, unknown>([...services].map((key) => [key, placeholder]));
  known.set(
    "t3/mcp/McpInvocationContext",
    new Proxy({}, { get: (_target, key) => Reflect.get(caller, key) as unknown }),
  );
  const listed = own.gen(function* () {
    const client = yield* makeClient(layerTools, { protocols: [protocol] });
    const tools: Record<string, Entry> = {};
    for (const { tool } of client.server.tools) {
      const { name, description, inputSchema, outputSchema, ...hints } = tool;
      const texts = leavesOf({ ...hints }).flatMap(([path, value]) =>
        value === undefined ? [] : [`${path}=${stableJson(value)}`],
      );
      tools[name] = {
        value: description ?? "",
        items: [
          ...texts,
          ...describeJsonSchema(inputSchema, "in"),
          ...describeJsonSchema(outputSchema, "out"),
        ],
      };
    }
    for (const [name, shape] of callers) {
      caller = shape;
      const shown = new Set((yield* client.listTools({})).tools.map((tool) => tool.name));
      for (const [tool, { items }] of Object.entries(tools)) {
        items?.push(`${shown.has(tool) ? "shown to" : "hidden from"} ${name}`);
      }
    }
    return tools;
  });
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const exit = yield* Effect.promise(() =>
      runIn(
        own,
        own
          .scoped(listed)
          .pipe(own.provideContext(Context.makeUnsafe(known) as ContextModule.Context<never>)),
      ),
    );
    if (exit._tag === "Success") return exit.value;
    const missing = /Service not found: ([^\s()]+)/.exec(String(exit.cause))?.[1];
    if (missing === undefined || known.has(missing)) {
      return yield* new ProgramLoadError({ file: "McpHttpServer.ts", cause: exit.cause });
    }
    known.set(missing, placeholder);
  }
  return yield* new ProgramLoadError({ file: "McpHttpServer.ts", cause: "too many services" });
});
