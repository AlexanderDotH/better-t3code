import { type ProviderInstanceId, ProviderSpeechError } from "@t3tools/contracts";
import { decodeSpeechPcmRequest, encodeSpeechWav } from "@t3tools/shared/speech";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { failEnvironmentInvalidRequest } from "../auth/http.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as SpeechService from "../speech/SpeechService.ts";

const parseSamples = Option.liftThrowable((payload: Uint8Array) =>
  SpeechService.decodeSpeechPcm(decodeSpeechPcmRequest(payload).pcm),
);

/** Transcribes a recording with a provider instance's own speech service and sign-in. */
export const make = Effect.gen(function* () {
  const providerInstances = yield* ProviderInstanceRegistry.ProviderInstanceRegistry;
  return Effect.fn("BetterT3ProviderTranscription.transcribe")(function* (
    instanceId: ProviderInstanceId,
    payload: Uint8Array,
  ) {
    const samples = parseSamples(payload);
    if (Option.isNone(samples)) return yield* failEnvironmentInvalidRequest("invalid_audio");
    const instance = yield* providerInstances.getInstance(instanceId);
    const provider = instance
      ? ((yield* instance.snapshot.getSnapshot).displayName ?? instance.driverKind)
      : instanceId;
    if (!instance?.enabled || !instance.transcribeAudio)
      return yield* new ProviderSpeechError({ provider, reason: "unsupported" });
    const text = yield* instance.transcribeAudio(encodeSpeechWav(samples.value)).pipe(
      Effect.timeoutOrElse({
        duration: "2 minutes",
        orElse: () => Effect.fail(new ProviderSpeechError({ provider, reason: "unavailable" })),
      }),
    );
    return { text };
  });
});
