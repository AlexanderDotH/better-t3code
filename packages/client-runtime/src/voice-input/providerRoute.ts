import type { ServerProvider } from "@t3tools/contracts";

/**
 * What happens to a recording when the chat's provider handles voice: the model hears it, the
 * provider's own speech service transcribes it, or AssemblyAI steps in. Null when nothing can.
 */
export type ProviderVoiceRoute = "audio-message" | "transcription" | "assembly-ai";

export function resolveProviderVoiceRoute(input: {
  readonly provider: Pick<ServerProvider, "voiceInput" | "models"> | null | undefined;
  readonly model: string | null | undefined;
  /** Live uses the transcript for the stop word and the on-screen echo when available. */
  readonly mode?: "dictation" | "live";
  /** False for editors whose text goes out without attachments. */
  readonly acceptsRecordings: boolean;
  /** AssemblyAI is set up and the person allowed it to step in. */
  readonly assemblyAiFallback: boolean;
}): ProviderVoiceRoute | null {
  const { voiceInput, models } = input.provider ?? {};
  if (input.mode === "live" && voiceInput?.transcription) return "transcription";
  const modelHears = models
    ?.find((model) => model.slug === input.model)
    ?.capabilities?.inputModalities?.includes("audio");
  if (input.acceptsRecordings && voiceInput?.audioMessages && modelHears) return "audio-message";
  if (voiceInput?.transcription) return "transcription";
  return input.assemblyAiFallback ? "assembly-ai" : null;
}
