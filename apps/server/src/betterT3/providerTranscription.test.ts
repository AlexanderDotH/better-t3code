import * as NodeServices from "@effect/platform-node/NodeServices";
import { it as effectIt } from "@effect/vitest";
import {
  AuthOrchestrationOperateScope,
  AuthSessionId,
  DEFAULT_SERVER_SETTINGS,
  DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS,
  EnvironmentAuthenticatedAuth,
  EnvironmentAuthenticatedPrincipal,
  EnvironmentVoiceHttpApi,
  ProviderSpeechError,
} from "@t3tools/contracts";
import type { ProviderInstance } from "@t3tools/provider-core/server/driver";
import { encodeSpeechPcmRequest } from "@t3tools/shared/speech";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServer from "effect/http/HttpServer";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import { expect, vi } from "vite-plus/test";

import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as CloudSpeech from "../speech/CloudSpeech.ts";
import { speechHttpApiLayer } from "../speech/http.ts";
import * as LocalSpeechSynthesis from "../speech/LocalSpeechSynthesis.ts";
import * as MathSpeech from "../speech/MathSpeech.ts";
import * as OpenRouterSignIn from "../speech/OpenRouterSignIn.ts";
import * as SpeechService from "../speech/SpeechService.ts";
import * as SpeechSynthesisStreams from "../speech/synthesisStreams.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";

const decodeSessionId = Schema.decodeUnknownSync(AuthSessionId);

const operator = Layer.succeed(EnvironmentAuthenticatedAuth, (effect) =>
  effect.pipe(
    Effect.provideService(EnvironmentAuthenticatedPrincipal, {
      sessionId: decodeSessionId("voice-test"),
      subject: "test",
      method: "bearer-access-token",
      scopes: new Set([AuthOrchestrationOperateScope]),
    }),
  ),
);

const unusedSpeechServices = Layer.mergeAll(
  Layer.mock(OpenRouterSignIn.OpenRouterSignIn)({}),
  Layer.mock(MathSpeech.MathSpeech)({}),
  Layer.mock(ServerEnvironment.ServerEnvironment)({}),
  Layer.mock(LocalSpeechSynthesis.LocalSpeechSynthesis)({}),
  Layer.mock(SpeechService.SpeechService)({}),
  Layer.mock(CloudSpeech.CloudSpeech)({}),
  Layer.mock(SpeechSynthesisStreams.SpeechSynthesisStreams)({}),
  Layer.mock(ProviderRegistry.ProviderRegistry)({ getProviders: Effect.succeed([]) }),
  Layer.mock(TextGeneration.TextGeneration)({}),
  Layer.mock(ServerSettings.ServerSettingsService)({
    getSettings: Effect.succeed(DEFAULT_SERVER_SETTINGS),
  }),
);

effectIt.effect("sends a recording only to the provider the draft talks to", () =>
  Effect.gen(function* () {
    const transcribeAudio = vi.fn((_wav: ArrayBuffer) => Effect.succeed("Run the tests."));
    const instance = (fields: Partial<ProviderInstance>) =>
      ({
        enabled: true,
        driverKind: "codex",
        snapshot: { getSnapshot: Effect.succeed({ displayName: "Codex" }) },
        ...fields,
      }) as unknown as ProviderInstance;
    const instances: Record<string, ProviderInstance> = {
      codex: instance({ transcribeAudio }),
      codex_out: instance({
        transcribeAudio: () =>
          Effect.fail(
            new ProviderSpeechError({
              provider: "Codex",
              reason: "signed-out",
              cause: new Error("Diagnostic containing a fixture credential"),
            }),
          ),
      }),
      claude: instance({}),
    };
    const { handler, dispose } = HttpRouter.toWebHandler(
      HttpApiBuilder.layer(HttpApi.make("environment").add(EnvironmentVoiceHttpApi)).pipe(
        Layer.provide(speechHttpApiLayer),
        Layer.provide(operator),
        Layer.provide(
          Layer.mock(ProviderInstanceRegistry.ProviderInstanceRegistry)({
            getInstance: (instanceId) => Effect.succeed(instances[instanceId]),
          }),
        ),
        Layer.provide(unusedSpeechServices),
        Layer.provide(HttpServer.layerServices),
        Layer.provide(NodeServices.layer),
      ),
      { disableLogger: true },
    );
    yield* Effect.addFinalizer(() => Effect.promise(dispose));
    const context = yield* Layer.build(NodeServices.layer);
    const transcribe = (instanceId: string) =>
      Effect.promise(async () => {
        const response = await handler(
          new Request(`http://localhost/api/voice/provider/${instanceId}/transcribe`, {
            method: "POST",
            headers: { "content-type": "application/octet-stream" },
            body: encodeSpeechPcmRequest(new Uint8Array(8), DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS),
          }),
          context,
        );
        return { status: response.status, body: await response.json() };
      });
    expect(yield* transcribe("codex")).toEqual({ status: 200, body: { text: "Run the tests." } });
    expect(new TextDecoder().decode(transcribeAudio.mock.calls[0]![0].slice(0, 4))).toBe("RIFF");
    expect(yield* transcribe("codex_out")).toEqual({
      status: 422,
      body: { _tag: "ProviderSpeechError", provider: "Codex", reason: "signed-out" },
    });
    expect(yield* transcribe("claude")).toMatchObject({
      status: 422,
      body: { reason: "unsupported" },
    });
    expect(transcribeAudio).toHaveBeenCalledTimes(1);
  }).pipe(Effect.scoped),
);
