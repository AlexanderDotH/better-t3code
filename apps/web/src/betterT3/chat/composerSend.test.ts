import { AgentAppId, MessageId, ProjectId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import type { StartThreadTurnInput } from "@t3tools/client-runtime/operations";
import { describe, expect, it } from "vite-plus/test";

import composerSendSource from "../../components/chat/useComposerSend.ts?raw";
import { type BetterT3TurnExtras, withBetterT3TurnFields } from "./composerSend";

const modelSelection = { instanceId: ProviderInstanceId.make("codex"), model: "model" };

// What the shared send code builds: always the default interaction mode, none of the fork fields.
const sharedTurn: StartThreadTurnInput = {
  threadId: ThreadId.make("thread"),
  message: { messageId: MessageId.make("message"), role: "user", text: "hello", attachments: [] },
  modelSelection,
  titleSeed: "hello",
  runtimeMode: "full-access",
  interactionMode: "default",
  dispatchMode: "auto",
  createdAt: "2026-01-01T00:00:00.000Z",
};

const plainChat: BetterT3TurnExtras = {
  composerMode: "default",
  interactionMode: "default",
  planModeEnabled: false,
  voice: false,
  fetchMode: undefined,
  editedAppId: undefined,
};

describe("withBetterT3TurnFields", () => {
  it("sends the chat mode, plan, Deep Plan, voice and Fetch choices over the shared defaults", () => {
    const turn = withBetterT3TurnFields(sharedTurn, {
      composerMode: "deep-plan",
      interactionMode: "plan",
      planModeEnabled: true,
      voice: true,
      fetchMode: "repository-exploration",
      editedAppId: undefined,
    });
    expect(turn).toEqual({
      ...sharedTurn,
      interactionMode: "plan",
      allowAgentPlanMode: true,
      voiceMode: true,
      deepPlanning: true,
      fetchMode: "repository-exploration",
    });
    expect(withBetterT3TurnFields(sharedTurn, { ...plainChat, composerMode: "chat" })).toEqual({
      ...sharedTurn,
      allowAgentPlanMode: false,
    });
  });

  it("creates the thread in the chosen mode and for the edited app", () => {
    const createThread = {
      projectId: ProjectId.make("project"),
      title: "hello",
      modelSelection,
      runtimeMode: "full-access" as const,
      interactionMode: "default" as const,
      branch: null,
      worktreePath: null,
      createdAt: "2026-01-01T00:00:00.000Z",
    };
    const prepareWorktree = { projectCwd: "/repo", baseBranch: "main" };
    const editedAppId = AgentAppId.make("app");
    const turn = withBetterT3TurnFields(
      { ...sharedTurn, bootstrap: { createThread, prepareWorktree } },
      { ...plainChat, interactionMode: "plan", editedAppId },
    );
    expect(turn.bootstrap).toEqual({
      createThread: { ...createThread, interactionMode: "plan", editedAppId },
      prepareWorktree,
    });
  });

  it("is what the composer starts its turn through", () => {
    // The shared send code calls the plain command with its defaults; the fork fields reach the
    // server only while the composer's own turn goes through the wrapped start.
    const starts = composerSendSource.match(
      /= (\w+)\(\{\s+environmentId,\s+input: \{\s+threadId: threadIdForSend,\s+message: \{\s+messageId: messageIdForSend,/g,
    );
    expect(starts).toHaveLength(1);
    expect(starts?.[0]).toMatch(/^= startBetterT3Turn\(/);
    expect(composerSendSource).toContain(
      "const startBetterT3Turn = betterT3Send.turnStarter(startThreadTurn, {",
    );
  });
});
