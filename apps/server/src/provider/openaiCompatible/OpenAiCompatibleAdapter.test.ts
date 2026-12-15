import { expect, it, describe } from "@effect/vitest";
import {
  ProviderInstanceId,
  ProviderSessionId,
  ThreadId,
  TurnId,
  type OpenAiCompatibleSettings,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { HttpClient, HttpClientResponse } from "effect/http";
import {
  makeOpenAiCompatibleAdapter,
  makeOpenAiCompatibleHistoryStrategy,
  resolveOpenAiCompatibleModel,
} from "./OpenAiCompatibleAdapter.ts";
import { FIREWORKS_BASE_URL, OPENAI_COMPATIBLE_PROFILES } from "./OpenAiCompatibleProfile.ts";
import { OpenAiCompatibleProtocolError } from "./OpenAiCompatibleProtocol.ts";
import { makeOpenAiCompatibleTransport } from "./OpenAiCompatibleTransport.ts";
import {
  nativeProviderTestLayer,
  nativeProviderTurnInput,
  runNativeProviderTurn,
} from "../testUtils/nativeProviderV2.ts";
const INSTANCE = ProviderInstanceId.make("compatible-test");
const SETTINGS = {
  enabled: true,
  protocol: "chat-completions",
  baseUrl: "http://localhost:1234/v1",
  defaultModel: "local/custom-coder",
  customModels: [],
} satisfies OpenAiCompatibleSettings;
const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const decodeBody = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);
const sse = (frames: ReadonlyArray<unknown>) =>
  [...frames.map((frame) => `data: ${encodeJson(frame)}\n\n`), "data: [DONE]\n\n"].join("");
const TOOL_ROUND = sse([
  {
    model: "glm-5p3-flash",
    choices: [{ index: 0, delta: { reasoning_content: "Read the file first." } }],
  },
  {
    choices: [
      {
        index: 0,
        delta: {
          tool_calls: [
            {
              index: 0,
              id: "call-1",
              type: "function",
              function: { name: "read_file", arguments: '{"path":"a.ts"}' },
            },
          ],
        },
        finish_reason: "tool_calls",
      },
    ],
  },
]);
const ANSWER_ROUND = sse([
  { choices: [{ index: 0, delta: { content: "Done." }, finish_reason: "stop" }] },
]);
const toolHarness = {
  declarations: () =>
    Effect.succeed([
      { name: "read_file", description: "Read a file", inputSchema: { type: "object" } },
    ]),
  isAvailable: () => Effect.succeed(true),
  requiresApproval: () => false,
  requestType: () => "dynamic_tool_call" as const,
  approvalDetail: (name: string) => name,
  execute: () =>
    Effect.succeed({
      ok: true,
      itemType: "dynamic_tool_call" as const,
      title: "read_file",
      detail: "Read a.ts",
      output: { text: "export {}" },
    }),
};

describe("Compatible model and persistence policy", () => {
  it("accepts explicit manual models without a catalog or configured default", () => {
    expect(resolveOpenAiCompatibleModel(SETTINGS, "  model-not-in-catalog  ")).toEqual({
      ok: true,
      model: "model-not-in-catalog",
    });
    expect(resolveOpenAiCompatibleModel({ ...SETTINGS, defaultModel: "" }, "manual-model")).toEqual(
      { ok: true, model: "manual-model" },
    );
    expect(resolveOpenAiCompatibleModel(SETTINGS)).toEqual({
      ok: true,
      model: SETTINGS.defaultModel,
    });
    expect(resolveOpenAiCompatibleModel({ ...SETTINGS, enabled: false })).toMatchObject({
      ok: false,
    });
    expect(resolveOpenAiCompatibleModel({ ...SETTINGS, defaultModel: "" })).toMatchObject({
      ok: false,
    });
  });

  it.effect("validates persisted identity and turn boundaries", () =>
    Effect.gen(function* () {
      const history = makeOpenAiCompatibleHistoryStrategy({
        driverKind: "lmstudio",
        instanceId: INSTANCE,
        baseUrl: SETTINGS.baseUrl,
      });
      const persisted = {
        sessionId: "session-1",
        history: [{ type: "user" as const, content: "Hello" }],
        turns: [{ id: TurnId.make("turn-1"), historyStart: 0, historyEnd: 1, items: [] }],
        totalProcessedTokens: 10,
      };
      expect(yield* history.decode(history.encode(persisted), "session-1")).toEqual({
        history: persisted.history,
        turns: persisted.turns,
        totalProcessedTokens: 10,
      });
      const wrongSession = yield* history
        .decode(history.encode(persisted), "session-2")
        .pipe(Effect.flip);
      expect(wrongSession.detail).toContain("different provider instance");
      const invalid = history.encode({
        ...persisted,
        turns: [{ ...persisted.turns[0]!, historyEnd: 2 }],
      });
      expect((yield* history.decode(invalid, "session-1").pipe(Effect.flip)).detail).toContain(
        "turn boundaries",
      );
    }),
  );
});

it.layer(nativeProviderTestLayer)("Compatible V2 adapters", (it) => {
  it.effect.each(["openaiCompatible", "lmstudio"] as const)(
    "%s permits manual models and rejects history for a changed endpoint",
    (driverKind) =>
      Effect.gen(function* () {
        const threadId = ThreadId.make(`${driverKind}-v2`);
        const modelSelection = { instanceId: INSTANCE, model: "manual-model", options: [] };
        const runtimePolicy = {
          runtimeMode: "full-access" as const,
          interactionMode: "default" as const,
          cwd: null,
        };
        const options = {
          driverKind,
          instanceId: INSTANCE,
          transport: {
            baseUrl: SETTINGS.baseUrl,
            protocol: SETTINGS.protocol,
            listModels: Effect.fail(
              new OpenAiCompatibleProtocolError({ message: "Catalog unavailable" }),
            ),
            streamRound: () =>
              Stream.succeed({
                type: "completed" as const,
                model: "manual-model",
                assistantText: "Answer",
                historyItems: [{ type: "assistant" as const, content: "Answer" }],
                toolCalls: [],
              }),
          },
          harness: {
            declarations: () => Effect.succeed([]),
            isAvailable: () => Effect.succeed(false),
            requiresApproval: () => false,
            requestType: () => "dynamic_tool_call" as const,
            approvalDetail: (name: string) => name,
            execute: () => Effect.die("No tool expected"),
          },
        };
        const adapter = yield* makeOpenAiCompatibleAdapter(SETTINGS, options);
        const runtime = yield* adapter.openSession({
          threadId,
          providerSessionId: ProviderSessionId.make(`${driverKind}-session`),
          modelSelection,
          runtimePolicy,
        });
        const providerThread = yield* runtime.ensureThread({
          threadId,
          modelSelection,
          runtimePolicy,
        });
        const events = yield* runNativeProviderTurn(
          runtime,
          yield* nativeProviderTurnInput(providerThread, 1, modelSelection),
        );
        expect(
          events.some(
            (event) => event.type === "message.updated" && event.message.text === "Answer",
          ),
        ).toBe(true);
        const changed = yield* makeOpenAiCompatibleAdapter(
          { ...SETTINGS, baseUrl: "http://localhost:4321/v1" },
          {
            ...options,
            transport: { ...options.transport, baseUrl: "http://localhost:4321/v1" },
          },
        );
        const resumed = yield* changed.openSession({
          threadId,
          providerSessionId: ProviderSessionId.make(`${driverKind}-changed`),
          modelSelection,
          runtimePolicy,
        });
        const failure = yield* resumed.resumeThread({ providerThread }).pipe(Effect.flip);
        expect(failure._tag).toBe("ProviderAdapterProtocolError");
      }),
  );

  const runToolLoop = Effect.fn("OpenAiCompatibleAdapter.test.runToolLoop")(function* (
    driverKind: "fireworks" | "openaiCompatible",
    efforts: ReadonlyArray<string>,
  ) {
    const bodies: Array<Record<string, unknown>> = [];
    const transport = yield* makeOpenAiCompatibleTransport({
      baseUrl: FIREWORKS_BASE_URL,
      resolveApiKey: Effect.succeedNone,
      profile: OPENAI_COMPATIBLE_PROFILES[driverKind],
    }).pipe(
      Effect.provideService(
        HttpClient.HttpClient,
        HttpClient.make((request) => {
          if (request.body._tag === "Uint8Array")
            bodies.push(decodeBody(new TextDecoder().decode(request.body.body)));
          return Effect.succeed(
            HttpClientResponse.fromWeb(
              request,
              new Response(bodies.length % 2 === 1 ? TOOL_ROUND : ANSWER_ROUND),
            ),
          );
        }),
      ),
    );
    const adapter = yield* makeOpenAiCompatibleAdapter(
      { ...SETTINGS, baseUrl: FIREWORKS_BASE_URL, defaultModel: "auto" },
      { driverKind, instanceId: INSTANCE, transport, harness: toolHarness },
    );
    const threadId = ThreadId.make(`${driverKind}-tool-loop`);
    const runtimePolicy = {
      runtimeMode: "full-access" as const,
      interactionMode: "default" as const,
      cwd: null,
    };
    const selection = (effort: string | undefined) => ({
      instanceId: INSTANCE,
      model: "auto",
      options: effort === undefined ? [] : [{ id: "reasoningEffort", value: effort }],
    });
    const runtime = yield* adapter.openSession({
      threadId,
      providerSessionId: ProviderSessionId.make(`${driverKind}-tool-loop`),
      modelSelection: selection(efforts[0]),
      runtimePolicy,
    });
    const providerThread = yield* runtime.ensureThread({
      threadId,
      modelSelection: selection(efforts[0]),
      runtimePolicy,
    });
    const terminals = [];
    const turnModels = [];
    for (const [index, effort] of efforts.entries()) {
      const events = yield* runNativeProviderTurn(
        runtime,
        yield* nativeProviderTurnInput(providerThread, index + 1, selection(effort)),
      );
      terminals.push(events.at(-1));
      turnModels.push(
        events
          .flatMap((event) =>
            event.type === "provider_turn.updated" ? [event.providerTurn.model] : [],
          )
          .at(-1),
      );
    }
    return { bodies, terminals, turnModels, sessionId: providerThread.nativeThreadRef?.nativeId };
  });

  it.effect("Fireworks sends the selected effort and thread cache key and replays reasoning", () =>
    Effect.gen(function* () {
      const { bodies, terminals, turnModels, sessionId } = yield* runToolLoop("fireworks", [
        "high",
        "extreme",
      ]);
      expect(turnModels[0]).toBe("glm-5p3-flash");
      expect(terminals).toMatchObject([
        { type: "turn.terminal", status: "completed" },
        {
          type: "turn.terminal",
          status: "failed",
          failure: { message: expect.stringContaining("Reasoning effort 'extreme'") },
        },
      ]);
      expect(sessionId).toBeTruthy();
      expect(bodies).toMatchObject([
        { reasoning_effort: "high", prompt_cache_key: sessionId },
        {
          reasoning_effort: "high",
          prompt_cache_key: sessionId,
          messages: expect.arrayContaining([
            expect.objectContaining({
              role: "assistant",
              reasoning_content: "Read the file first.",
              tool_calls: [expect.objectContaining({ id: "call-1" })],
            }),
          ]),
        },
      ]);
    }),
  );

  it.effect("generic endpoints ignore reasoning efforts and send no Fireworks extras", () =>
    Effect.gen(function* () {
      const { bodies, terminals, turnModels } = yield* runToolLoop("openaiCompatible", ["extreme"]);
      expect(terminals).toMatchObject([{ type: "turn.terminal", status: "completed" }]);
      expect(turnModels).toEqual([undefined]);
      expect(bodies).toHaveLength(2);
      for (const body of bodies) {
        expect(body).not.toHaveProperty("reasoning_effort");
        expect(body).not.toHaveProperty("prompt_cache_key");
        expect(body).not.toHaveProperty("stream_options");
      }
      expect(bodies[1]?.messages).toContainEqual({
        role: "assistant",
        content: null,
        tool_calls: [
          {
            id: "call-1",
            type: "function",
            function: { name: "read_file", arguments: '{"path":"a.ts"}' },
          },
        ],
      });
    }),
  );
});
