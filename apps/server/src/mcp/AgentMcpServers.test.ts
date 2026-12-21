import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { McpServerId, ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as ServerSettings from "../serverSettings.ts";
import { adoptMcpServer } from "./AgentMcpServerAdoption.ts";
import { McpConfigEngineLive } from "./McpConfigEngine.ts";
import * as AgentMcpServers from "./AgentMcpServers.ts";
import { parseClaudeJson, parseCodexToml } from "./AgentMcpServers.ts";

it("brings references along and leaves written secrets for the user", () => {
  const [server] = parseClaudeJson(
    JSON.stringify({
      mcpServers: {
        tracker: {
          type: "http",
          url: "https://tracker.example/mcp",
          headers: {
            Authorization: "Bearer sk-live-123",
            "X-Team": "${TEAM_ID}",
            "X-Key": "${KEY:-sk-live-456}",
          },
        },
      },
    }),
  );
  assert.deepStrictEqual(server?.transport, {
    type: "http",
    url: "https://tracker.example/mcp",
    headers: [
      { name: "Authorization", value: "", sensitive: true },
      { name: "X-Team", value: "${TEAM_ID}", sensitive: false },
      { name: "X-Key", value: "", sensitive: true },
    ],
  });
  assert.deepStrictEqual(server?.valuesToEnter, ["Authorization header", "X-Key header"]);
});

it("reads Codex's passed-through variables and bearer token as references", () => {
  const servers = parseCodexToml(`
[mcp_servers.notes]
command = "notes-mcp"
args = ["--stdio"]
env_vars = ["NOTES_HOME", "NOTES_TEAM"]
cwd = "/srv"

[mcp_servers.notes.env]
NOTES_TEAM = "\${TEAM}"

[mcp_servers.tracker]
url = "https://tracker.example/mcp"
bearer_token_env_var = "TRACKER_TOKEN"
enabled = false
`);
  assert.deepStrictEqual(
    servers.map(({ name, transport, dropped, disabled }) => ({
      name,
      transport,
      dropped,
      disabled,
    })),
    [
      {
        name: "notes",
        transport: {
          type: "stdio",
          command: "notes-mcp",
          args: ["--stdio"],
          // The value written out wins over the one passed through; an unset one is skipped.
          env: [
            { name: "NOTES_TEAM", value: "${TEAM}", sensitive: false },
            { name: "NOTES_HOME", value: "${NOTES_HOME:-}", sensitive: false },
          ],
        },
        dropped: ["cwd"],
        disabled: false,
      },
      {
        name: "tracker",
        transport: {
          type: "http",
          url: "https://tracker.example/mcp",
          headers: [{ name: "Authorization", value: "Bearer ${TRACKER_TOKEN}", sensitive: false }],
        },
        dropped: [],
        disabled: true,
      },
    ],
  );
});

it.effect("lists a server several agents share once, with each file", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const home = yield* fs.makeTempDirectoryScoped();
    const notes = { command: "notes-mcp", args: [] };
    yield* fs.writeFileString(
      path.join(home, ".claude.json"),
      JSON.stringify({ mcpServers: { notes, old: { type: "sse", url: "https://old.example" } } }),
    );
    yield* fs.makeDirectory(path.join(home, ".cursor"));
    // Cursor allows comments.
    yield* fs.writeFileString(
      path.join(home, ".cursor", "mcp.json"),
      `{ // mine\n "mcpServers": ${JSON.stringify({ notes })} }`,
    );
    const agentServers = yield* AgentMcpServers.AgentMcpServers;
    const { servers } = yield* agentServers.list.pipe(
      Effect.provideService(HostProcess.HomeDirectory, home),
      Effect.provideService(HostProcess.Environment, {}),
    );
    assert.deepStrictEqual(
      servers.map(({ name, unsupported, sources }) => ({ name, unsupported, sources })),
      [
        {
          name: "notes",
          unsupported: undefined,
          sources: [
            {
              agent: "Claude",
              driver: ProviderDriverKind.make("claudeAgent"),
              file: "~/.claude.json",
            },
            {
              agent: "Grok Build",
              driver: ProviderDriverKind.make("cursor"),
              file: "~/.cursor/mcp.json",
            },
          ],
        },
        {
          name: "old",
          unsupported: "sse",
          sources: [
            {
              agent: "Claude",
              driver: ProviderDriverKind.make("claudeAgent"),
              file: "~/.claude.json",
            },
          ],
        },
      ],
    );
  }).pipe(
    Effect.scoped,
    Effect.provide(AgentMcpServers.layer.pipe(Layer.provideMerge(NodeServices.layer))),
  ),
);

const adoptionLayer = Layer.merge(AgentMcpServers.layer, McpConfigEngineLive).pipe(
  Layer.provideMerge(ServerSettings.layer),
  Layer.provideMerge(ServerSecretStore.layer),
  Layer.provideMerge(ManagedPolicy.layerTest()),
  Layer.provideMerge(SqlitePersistence.layerMemory),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "t3-adopt-mcp-" })),
  Layer.provideMerge(Layer.merge(NodeServices.layer, NodeCrypto.layer)),
);

it.effect(
  "re-reads only a known agent file and keeps values out of the settings file and client responses",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const agents = yield* AgentMcpServers.AgentMcpServers;
      const settings = yield* ServerSettings.ServerSettingsService;
      const { settingsPath } = yield* ServerConfig.ServerConfig;
      const home = yield* fs.makeTempDirectoryScoped();
      const folder = path.join(home, ".config", "opencode");
      const file = path.join(folder, "opencode.json");
      yield* fs.makeDirectory(folder, { recursive: true });
      const contents = (token: string) =>
        JSON.stringify({
          mcp: {
            servers: {
              docs: { type: "local", command: ["notes", "--stdio"], environment: { TOKEN: token } },
              tasks: {
                type: "remote",
                url: "https://tasks.example/mcp",
                headers: { Authorization: "Bearer private" },
              },
            },
          },
        });
      yield* fs.writeFileString(file, contents("original-secret"));
      const source = {
        kind: "file" as const,
        driver: ProviderDriverKind.make("opencode"),
        file: "~/.config/opencode/opencode.json",
        name: "docs",
      };
      const providers = [ProviderInstanceId.make("codex")];
      yield* Effect.gen(function* () {
        const { servers } = yield* agents.list;
        assert.deepStrictEqual(servers[0]?.transport, {
          type: "stdio",
          command: "notes",
          args: ["--stdio"],
          env: [{ name: "TOKEN", value: "", sensitive: true }],
        });
        assert.notInclude(JSON.stringify(servers), "Bearer private");
        yield* fs.writeFileString(file, contents("partial-secret").slice(0, -2));
        yield* Effect.flip(adoptMcpServer({ source, name: "docs" }));
        yield* fs.writeFileString(file, contents("updated-secret"));
        yield* fs.writeFileString(path.join(home, "other.json"), contents("other-secret"));
        yield* Effect.flip(
          adoptMcpServer({ source: { ...source, file: "~/other.json" }, name: "other" }),
        );
        assert.deepStrictEqual(yield* adoptMcpServer({ source, name: "docs", providers }), {
          name: "docs",
        });
        yield* Effect.flip(adoptMcpServer({ source: { ...source, name: "tasks" }, name: "docs" }));
        yield* adoptMcpServer({ source: { ...source, name: "tasks" }, name: "tasks" });
        yield* fs.makeDirectory(path.join(home, ".codex"));
        yield* fs.writeFileString(
          path.join(home, ".codex", "config.toml"),
          `
[mcp_servers.rider]
url = "https://rider.example/mcp"
env_http_headers = { "X-Rider" = "RIDER_KEY" }
`,
        );
        yield* adoptMcpServer({
          source: {
            kind: "file",
            driver: ProviderDriverKind.make("codex"),
            file: "~/.codex/config.toml",
            name: "rider",
          },
          name: "rider",
        });
      }).pipe(
        Effect.provideService(HostProcess.HomeDirectory, home),
        Effect.provideService(HostProcess.Environment, {}),
      );

      yield* adoptMcpServer({
        source: { kind: "saved", name: "tasks", override: true },
        name: "tasks-2",
        providers,
      });
      const saved = yield* settings.getSettings;
      assert.deepStrictEqual(saved.mcpServerProviders, { docs: providers, "tasks-2": providers });
      assert.deepStrictEqual(saved.mcpServers["tasks-2"], {
        ...saved.mcpServers.tasks!,
        overrideOf: "tasks",
      });
      yield* Effect.flip(
        adoptMcpServer({
          source: { kind: "saved", name: "tasks", override: true },
          name: "tasks-3",
          providers,
        }),
      );
      assert.isUndefined(saved.mcpServers.other);
      assert.deepStrictEqual(saved.mcpServers.rider?.transport, {
        type: "http",
        url: "https://rider.example/mcp",
        headers: [{ name: "X-Rider", value: "${RIDER_KEY:-}", sensitive: false }],
      });
      const docs = saved.mcpServers.docs?.transport;
      const tasks = saved.mcpServers.tasks?.transport;
      assert.equal(docs?.type === "stdio" && docs.env[0]?.value, "updated-secret");
      assert.equal(tasks?.type === "http" && tasks.headers[0]?.value, "Bearer private");
      const client = ServerSettings.redactServerSettingsForClient(saved, {
        secretReferences: true,
      });
      for (const text of [yield* fs.readFileString(settingsPath), JSON.stringify(client)]) {
        assert.notInclude(text, "updated-secret");
        assert.notInclude(text, "Bearer private");
      }
      assert.equal(yield* fs.readFileString(file), contents("updated-secret"));
    }).pipe(Effect.scoped, Effect.provide(adoptionLayer)),
);

it.effect("moves a legacy credential to its new name and leaves unsupported entries intact", () =>
  Effect.gen(function* () {
    const settings = yield* ServerSettings.ServerSettingsService;
    const id = McpServerId.make("old");
    const skipped = McpServerId.make("skipped");
    const server = {
      enabled: false,
      scope: "global" as const,
      providerRouting: { mode: "all" as const },
      transport: "stdio" as const,
      command: "notes",
      args: [],
      env: { TOKEN: { value: "legacy-secret", sensitive: true } },
    };
    yield* settings.updateSettings({
      mcp: {
        servers: [
          { ...server, id, name: "Old Name" },
          { ...server, id: skipped, name: "Skipped", cwd: "/srv" },
        ],
      },
    });
    yield* Effect.flip(adoptMcpServer({ source: { kind: "legacy", id: skipped }, name: "skip" }));
    yield* adoptMcpServer({ source: { kind: "legacy", id }, name: "notes" });
    const saved = yield* settings.getSettings;
    assert.deepStrictEqual(
      saved.mcp.servers.map((entry) => entry.id),
      [skipped],
    );
    assert.isUndefined(saved.mcpServers.skip);
    assert.isFalse(saved.mcpServers.notes?.enabled);
    const transport = saved.mcpServers.notes?.transport;
    assert.equal(transport?.type === "stdio" && transport.env[0]?.value, "legacy-secret");
  }).pipe(Effect.provide(adoptionLayer)),
);
