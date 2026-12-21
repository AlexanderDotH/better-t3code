import { describe, expect, it } from "vite-plus/test";

import { resolveProviderVoiceRoute } from "./providerRoute.ts";

type RouteInput = Parameters<typeof resolveProviderVoiceRoute>[0];

const provider = (
  voiceInput: NonNullable<RouteInput["provider"]>["voiceInput"],
  hearing: boolean,
): RouteInput["provider"] => ({
  ...(voiceInput ? { voiceInput } : {}),
  models: [
    {
      slug: "model",
      name: "Model",
      isCustom: false,
      capabilities: { inputModalities: hearing ? ["text", "audio"] : ["text"] },
    },
  ],
});
const everything = { audioMessages: true, transcription: true };

describe("resolveProviderVoiceRoute", () => {
  it.each<[string, Partial<RouteInput>, ReturnType<typeof resolveProviderVoiceRoute>]>([
    ["the model hears audio", { provider: provider(everything, true) }, "audio-message"],
    [
      "live can use the account’s transcript",
      { provider: provider(everything, true), mode: "live" },
      "transcription",
    ],
    [
      "live can only send a recording",
      { provider: provider({ audioMessages: true }, true), mode: "live" },
      "audio-message",
    ],
    [
      "live cannot attach audio and has consent to fall back",
      { provider: provider({ audioMessages: true }, true), mode: "live", acceptsRecordings: false },
      "assembly-ai",
    ],
    ["the model only reads", { provider: provider(everything, false) }, "transcription"],
    [
      "the draft cannot carry a recording",
      { provider: provider(everything, true), acceptsRecordings: false },
      "transcription",
    ],
    [
      "the provider cannot pass audio on",
      { provider: provider({ transcription: true }, true) },
      "transcription",
    ],
    ["the provider has no voice input", { provider: provider(undefined, true) }, "assembly-ai"],
    [
      "AssemblyAI was not allowed",
      { provider: provider(undefined, true), assemblyAiFallback: false },
      null,
    ],
    ["there is no provider", { provider: null, assemblyAiFallback: false }, null],
  ])("prefers the closest route when %s", (_, input, expected) => {
    expect(
      resolveProviderVoiceRoute({
        provider: null,
        model: "model",
        acceptsRecordings: true,
        assemblyAiFallback: true,
        ...input,
      }),
    ).toBe(expected);
  });
});
