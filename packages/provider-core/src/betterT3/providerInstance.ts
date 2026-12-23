import type { ProviderSpeechError } from "@t3tools/contracts";
import type * as Effect from "effect/Effect";

import type { ProviderAuthenticationFacet } from "../server/ProviderAuthentication.ts";
import type { ProviderHistorySyncFacet } from "../server/ProviderHistorySync.ts";
import type { BetterT3ProviderTextGeneration } from "./textGeneration.ts";

export interface BetterT3ProviderInstance {
  /**
   * Sends a finished 16 kHz mono WAV recording to this provider's own speech service, on the
   * instance's sign-in. The snapshot reports it as `voiceInput.transcription`.
   */
  readonly transcribeAudio?: (wav: ArrayBuffer) => Effect.Effect<string, ProviderSpeechError>;
  readonly decisionGeneration?: NonNullable<BetterT3ProviderTextGeneration["decisionGeneration"]>;
  readonly historySync?: ProviderHistorySyncFacet;
  readonly authentication?: ProviderAuthenticationFacet;
}
