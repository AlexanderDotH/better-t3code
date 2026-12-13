import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  type OrchestrationV2AppThread,
  type OrchestrationV2ThreadShell,
  ProjectId,
  ProjectMemoryError,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { Extensions } from "../extensions/Extensions.ts";
import { serializeProjectMemoryDocument } from "../projectMemory/ProjectMemoryDocument.ts";
import * as ProjectMemoryStore from "../projectMemory/ProjectMemoryStore.ts";
import * as ServerSettings from "../serverSettings.ts";
import { SkillEngine } from "../skills/Services/SkillEngine.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as TurnPromptContext from "./TurnPromptContext.ts";

const projectId = ProjectId.make("prompt-project");
const threadId = ThreadId.make("prompt-thread");
const rootLineage = { parentThreadId: null, relationshipToParent: null, rootThreadId: threadId };
const childLineage = {
  parentThreadId: ThreadId.make("prompt-parent"),
  relationshipToParent: "subagent",
  rootThreadId: ThreadId.make("prompt-parent"),
};
const thread = (fields: Partial<OrchestrationV2AppThread> = {}) =>
  ({ id: threadId, projectId, lineage: rootLineage, ...fields }) as OrchestrationV2AppThread;
const shell = (id: string, fields: Partial<OrchestrationV2ThreadShell> = {}) =>
  ({
    id: ThreadId.make(id),
    projectId,
    lineage: rootLineage,
    activeRunId: null,
    deletedAt: null,
    archivedAt: null,
    ...fields,
  }) as OrchestrationV2ThreadShell;

const memoryRead = {
  mode: "project",
  storage: "workspace",
  entries: [{ key: "build" }],
  markdown: "Use vp.\n",
} as never;

const flags = (values: Record<string, boolean>) =>
  ({
    betterT3Environment: {
      version: 1,
      initialization: "existing-install-migration",
      flags: { "knowledge.graph": false, "agent.projectCoordination": false, ...values },
    },
  }) as const;
const coordinationSettings = flags({ "agent.projectCoordination": true });

const notesDocument = serializeProjectMemoryDocument([
  {
    section: "code-map",
    key: "auth",
    content: "Login and sessions are handled here.",
    verified: true,
    sourceThreadId: threadId,
    paths: ["apps/server/src/auth"],
  } as never,
]);

const setup = (options: {
  readonly settings?: Parameters<typeof ServerSettings.layerTest>[0];
  readonly extension?: string;
  readonly threads?: ReadonlyArray<OrchestrationV2ThreadShell>;
  readonly read?: ProjectMemoryStore.ProjectMemoryStoreShape["read"];
  readonly view?: ProjectMemoryStore.ProjectMemoryStoreShape["view"];
  readonly rewrite?: SkillEngine["Service"]["rewritePromptForProvider"];
}) => {
  const calls = { read: 0, settings: 0, rewrite: 0, snapshot: 0 };
  const layer = TurnPromptContext.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.mock(Extensions)({ context: () => Effect.succeed(options.extension ?? "") }),
        Layer.mock(SkillEngine)({
          rewritePromptForProvider: (input) => {
            calls.rewrite += 1;
            return options.rewrite?.(input) ?? Effect.succeed(`expanded ${input.prompt}`);
          },
        }),
        Layer.mock(ProjectMemoryStore.ProjectMemoryStore)({
          read: (scope, request) => {
            calls.read += 1;
            return options.read?.(scope, request) ?? Effect.succeed(memoryRead);
          },
          view: (scope, request) =>
            options.view?.(scope, request) ?? Effect.die("project memory view is not set up"),
          getSettings: () => {
            calls.settings += 1;
            return Effect.succeed({
              projectId,
              settings: { memoryMode: "provider", allowAgentWrites: true },
            });
          },
        }),
        Layer.mock(ProjectionStore.ProjectionStoreV2)({
          getShellSnapshot: () => {
            calls.snapshot += 1;
            return Effect.succeed({ threads: options.threads ?? [] } as never);
          },
        }),
        ServerSettings.layerTest(options.settings ?? flags({})).pipe(
          Layer.provide(NodeServices.layer),
        ),
      ),
    ),
  );
  return { calls, layer };
};

const prepare = (
  input: Partial<Parameters<TurnPromptContext.TurnPromptContext["Service"]["prepare"]>[0]> = {},
) =>
  TurnPromptContext.TurnPromptContext.use((service) =>
    service.prepare({
      thread: thread(),
      workspaceRoot: "/prompt-project",
      modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
      text: "Fix the build",
      attachmentCount: 0,
      expandSkills: true,
      ...input,
    }),
  );

it.effect("gives a root chat its skills, memory and extension context", () => {
  const { calls, layer } = setup({ extension: "story ABC-12" });
  return Effect.gen(function* () {
    const prompt = yield* prepare();
    expect(prompt.text).toBe("expanded Fix the build");
    expect(prompt.memory).toBe("<t3code_project_memory>\nUse vp.\n</t3code_project_memory>");
    expect(prompt.projectContext).toBe("<extension_data>\nstory ABC-12\n</extension_data>");
    expect(prompt.projectMemoryMode).toBe("project");
    expect(calls).toMatchObject({ read: 1, settings: 0, snapshot: 0 });
  }).pipe(Effect.provide(layer));
});

it.effect("tells a root chat to search and keep notes, and lists the notes so far", () => {
  let allowAgentWrites = true;
  const { layer } = setup({
    settings: {},
    view: () =>
      Effect.succeed({
        status: "active",
        rawMarkdown: notesDocument,
        settings: { memoryMode: "project", allowAgentWrites },
      } as never),
  });
  return Effect.gen(function* () {
    const first = (yield* prepare()).memory ?? "";
    expect(first.startsWith("<t3code_project_knowledge>")).toBe(true);
    expect(first).toContain("`project_knowledge`");
    expect(first).toContain('section "code-map"');
    expect(first).toContain('action "graph"');
    expect(first).toContain("#keywords");
    expect(first).toContain("Notes so far: auth (apps/server/src/auth).");
    expect(first.endsWith("<t3code_project_memory>\nUse vp.\n</t3code_project_memory>")).toBe(true);

    allowAgentWrites = false;
    const readOnly = (yield* prepare()).memory ?? "";
    expect(readOnly).toContain("`project_knowledge`");
    expect(readOnly).not.toContain("project_memory`");
  }).pipe(Effect.provide(layer));
});

it.effect("reports an inactive memory mode without memory context", () => {
  const { layer } = setup({
    read: () => Effect.succeed({ mode: "off", storage: null, entries: [], markdown: "" } as never),
  });
  return Effect.gen(function* () {
    const prompt = yield* prepare();
    expect(prompt.memory).toBeUndefined();
    expect(prompt.projectMemoryMode).toBe("off");
  }).pipe(Effect.provide(layer));
});

it.effect.each([
  { name: "subagent", fields: { lineage: childLineage } },
  { name: "fetch worker", fields: { fetchWorker: { commandExecutionPolicy: "deny" } } },
] as const)("keeps root-chat context away from a $name", ({ fields }) => {
  const { calls, layer } = setup({
    settings: coordinationSettings,
    threads: [shell("peer", { activeRunId: "run" as never })],
  });
  return Effect.gen(function* () {
    const prompt = yield* prepare({ thread: thread(fields as never) });
    expect(prompt).toMatchObject({
      text: "expanded Fix the build",
      projectContext: undefined,
      memory: undefined,
      projectMemoryMode: "provider",
    });
    expect(calls).toMatchObject({ read: 0, settings: 1, snapshot: 0 });
  }).pipe(Effect.provide(layer));
});

it.effect.each([
  {
    name: "another active root chat",
    settings: coordinationSettings,
    threads: [shell("peer", { activeRunId: "run" as never })],
    coordinated: true,
  },
  {
    name: "a running reply topic of this chat",
    settings: coordinationSettings,
    threads: [
      shell(threadId),
      shell("reply", {
        activeRunId: "run" as never,
        lineage: childLineage as never,
        messageReply: { sourceThreadId: threadId } as never,
      }),
    ],
    coordinated: true,
  },
  {
    name: "only a working subagent",
    settings: coordinationSettings,
    threads: [shell("child", { activeRunId: "run" as never, lineage: childLineage as never })],
    coordinated: false,
  },
  {
    name: "the coordination flag off",
    settings: flags({}),
    threads: [shell("peer", { activeRunId: "run" as never })],
    coordinated: false,
  },
] as const)(
  "coordination instructions with $name: $coordinated",
  ({ settings, threads, coordinated }) => {
    const { layer } = setup({ settings, threads });
    return Effect.gen(function* () {
      const prompt = yield* prepare();
      expect(prompt.text.startsWith("<t3_project_agent_coordination>")).toBe(coordinated);
      expect(prompt.text.endsWith("expanded Fix the build")).toBe(true);
    }).pipe(Effect.provide(layer));
  },
);

it.effect("leaves provider commands and unexpandable prompts verbatim", () => {
  const { calls, layer } = setup({
    settings: coordinationSettings,
    threads: [shell("peer", { activeRunId: "run" as never })],
    rewrite: (input) => Effect.succeed(input.prompt),
  });
  return Effect.gen(function* () {
    expect((yield* prepare({ text: "/status" })).text).toBe("/status");
    const before = calls.rewrite;
    expect((yield* prepare({ text: "/compact", expandSkills: false })).text).toBe("/compact");
    expect(calls.rewrite).toBe(before);
  }).pipe(Effect.provide(layer));
});

it.effect("fails open to the plain prompt when every source breaks", () => {
  const failure = new ProjectMemoryError({ operation: "read", reason: "operation_failed" });
  const { layer } = setup({
    settings: coordinationSettings,
    read: () => Effect.fail(failure),
    rewrite: () => Effect.die("skills unavailable"),
  });
  return Effect.gen(function* () {
    const prompt = yield* prepare();
    expect(prompt.text).toBe("Fix the build");
    expect(prompt.memory).toBeUndefined();
    expect(prompt.projectMemoryMode).toBeUndefined();
  }).pipe(Effect.provide(layer));
});
