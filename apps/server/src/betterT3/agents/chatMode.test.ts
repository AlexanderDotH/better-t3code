import { assert, it } from "@effect/vitest";
import {
  type ProviderInteractionMode,
  type ProviderReplayTranscript,
  ProviderSessionId,
  type RuntimeMode,
  ThreadId,
} from "@t3tools/contracts";
import * as McpProviderSessions from "@t3tools/provider-core/server/McpProviderSessions";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";

import { makeTurnInput } from "../../orchestration-v2/Adapters/AcpAdapterV2.testkit.ts";
import { FxOrchestratorReplayHarness } from "../../orchestration-v2/Adapters/FxAdapterV2.testkit.ts";
import { PiOrchestratorReplayHarness } from "../../orchestration-v2/Adapters/PiAdapterV2.testkit.ts";
import { ProviderAdapterRegistryV2 } from "../../orchestration-v2/ProviderAdapterRegistry.ts";
import { SIMPLE_PROMPT } from "../../orchestration-v2/testkit/fixtures/shared.ts";
import { TOOL_CALL_DENIED_WRITE_PROMPT } from "../../orchestration-v2/testkit/fixtures/tool_call_denied_write/input.ts";
import {
  findReplayFixture,
  readReplayFixtureTranscript,
} from "../../orchestration-v2/testkit/ProviderReplayFixtures.ts";
import type { OrchestratorV2ProviderReplayHarness } from "../../orchestration-v2/testkit/ProviderReplayHarness.ts";

const threadId = ThreadId.make("thread-chat-mode");

const policy = (
  runtimeMode: RuntimeMode,
  interactionMode: ProviderInteractionMode,
): ProviderAdapter.ProviderAdapterV2RuntimePolicy => ({
  runtimeMode,
  interactionMode,
  cwd: process.cwd(),
});

/** A chat with a provider that plays a recorded conversation and fails on anything beyond it. */
const playRecording = Effect.fn("playRecording")(function* <
  Transcript extends ProviderReplayTranscript,
  Error,
>(harness: OrchestratorV2ProviderReplayHarness<Transcript, Error>, fixtureName: string) {
  const { modelSelection, transcriptFile } = findReplayFixture(fixtureName)!.providers.find(
    ({ driver }) => driver === harness.driver,
  )!;
  const recorded = yield* readReplayFixtureTranscript(transcriptFile);
  const transcript = yield* harness.decodeTranscript({
    ...recorded,
    // A recorded ACP prompt repeats T3's instructions for a Build turn.
    entries: recorded.entries.map((entry) =>
      entry.type === "expect_outbound" && entry.label === "request:session/prompt"
        ? { ...entry, frame: { kind: "request", method: "session/prompt", params: "<any>" } }
        : entry,
    ),
  });
  const context = yield* Layer.build(
    harness
      .makeProviderAdapterRegistryLayer(transcript)
      .pipe(Layer.provide(McpProviderSessions.layer)),
  );
  const { instanceId } = modelSelection;
  const adapter = yield* Context.get(context, ProviderAdapterRegistryV2).get(instanceId);
  const open = (runtimePolicy: ProviderAdapter.ProviderAdapterV2RuntimePolicy) =>
    adapter.openSession({
      threadId,
      providerSessionId: ProviderSessionId.make("provider-session-chat-mode"),
      modelSelection,
      runtimePolicy,
    });
  const prepareTurn = Effect.fn("prepareTurn")(function* (
    session: ProviderAdapter.ProviderAdapterV2SessionRuntime,
    runtimePolicy: ProviderAdapter.ProviderAdapterV2RuntimePolicy,
    messageText: string,
  ) {
    const providerThread = yield* session.ensureThread({ threadId, modelSelection, runtimePolicy });
    const now = yield* DateTime.now;
    const input = { threadId, providerThread, instanceId, modelSelection, runtimePolicy, now };
    const turn = makeTurnInput({ ...input, messageText });
    return { ...turn, appThread: { ...turn.appThread, title: `Replay fixture: ${fixtureName}` } };
  });
  return { open, prepareTurn };
});

it.effect("refuses Chat on Pi, which writes files and runs commands without asking", () =>
  Effect.gen(function* () {
    const detail = "Pi does not support read-only Chat mode. Choose a different provider for Chat.";
    const build = policy("full-access", "default");
    const chat = policy("full-access", "chat");
    const pi = yield* playRecording(PiOrchestratorReplayHarness, "simple");
    assert.propertyVal(yield* Effect.flip(pi.open(chat)), "detail", detail);

    const session = yield* pi.open(build);
    const turn = yield* pi.prepareTurn(session, build, SIMPLE_PROMPT);
    const refused = yield* Effect.flip(session.startTurn({ ...turn, runtimePolicy: chat }));
    assert.nestedPropertyVal(refused, "cause.detail", detail);

    yield* session.startTurn(turn);
    yield* session.events.pipe(
      Stream.takeUntil((event) => event.type === "turn.terminal"),
      Stream.runDrain,
    );
  }).pipe(Effect.scoped),
);

it.effect("refuses a write in Chat even where the provider's own rule asks the user", () =>
  Effect.gen(function* () {
    const chat = policy("auto", "chat");
    const fx = yield* playRecording(FxOrchestratorReplayHarness, "tool_call_denied_write");
    const session = yield* fx.open(chat);
    yield* session.startTurn(yield* fx.prepareTurn(session, chat, TOOL_CALL_DENIED_WRITE_PROMPT));
    const next = yield* session.events.pipe(
      Stream.filter(({ type }) => type === "runtime_request.updated" || type === "turn.terminal"),
      Stream.runHead,
    );
    assert.deepInclude(Option.getOrThrow(next), { type: "turn.terminal", status: "completed" });
  }).pipe(Effect.scoped),
);
