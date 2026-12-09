import * as Schema from "effect/Schema";
import { expect, it, describe } from "vite-plus/test";

import {
  EnvironmentSpeechModel,
  AssemblyAiVoiceSettings,
  DEFAULT_ASSEMBLY_AI_VOICE_SETTINGS,
  resolveAssemblyAiVoiceSettings,
  SpeechProcessDictationInput,
} from "./speech.ts";
const decodeModel = Schema.decodeUnknownSync(EnvironmentSpeechModel);
const encodeModel = Schema.encodeSync(EnvironmentSpeechModel);

it.each([
  { wire: { secondsPer30s: 2.1, cpuSecondsPer30s: 5 }, expected: { cpu: 5, accelerated: 2.1 } },
])("keeps speech benchmark $wire compatible with old and new clients", ({ wire, expected }) => {
  const model = {
    id: "test",
    name: "Test",
    description: "",
    size: 100,
    languages: ["en"],
    accuracy: 0,
    speed: 0,
    benchmark: { accuracy: { en: { grade: "A-", errorPercent: 4 } }, ...wire },
    recommended: false,
    supportsStreaming: false,
    supportsLanguageDetection: false,
    supportsTranslation: false,
    active: true,
    state: "installed",
  };
  const decoded = decodeModel(model);
  expect(decoded.benchmark).toEqual({
    accuracy: model.benchmark.accuracy,
    secondsPer30s: expected,
  });
  const encoded = encodeModel(decoded);
  const legacyBenchmark = Schema.Struct({ secondsPer30s: Schema.NullOr(Schema.Finite) });
  expect(Schema.decodeUnknownSync(legacyBenchmark)(encoded.benchmark)).toEqual({
    secondsPer30s: expected.accelerated,
  });
  expect(decodeModel(encoded)).toEqual(decoded);
  for (const secondsPer30s of ["2.1", { cpu: 5 }, Number.NaN]) {
    expect(() =>
      decodeModel({
        ...model,
        benchmark: { ...model.benchmark, secondsPer30s },
      }),
    ).toThrow();
  }
});

import { ProjectId } from "./baseSchemas.ts";
import { ServerSettings } from "./settings.ts";

const decodeSettings = Schema.decodeSync(ServerSettings);
const decodeVoiceSettings = Schema.decodeUnknownSync(AssemblyAiVoiceSettings);
const decodeDictation = Schema.decodeUnknownSync(SpeechProcessDictationInput);

describe("voice contracts", () => {
  it("decodes existing settings while adding conservative defaults", () => {
    const settings = decodeSettings({
      speechTranscription: { assemblyAi: { apiKey: { value: "test-key" } } },
    });
    expect(settings.speechTranscription.assemblyAi.voice).toEqual(
      DEFAULT_ASSEMBLY_AI_VOICE_SETTINGS,
    );
    expect(settings.speechTranscription.assemblyAi.voice.cleanupMode).toBe("conservative");
    expect(settings.speechTranscription.assemblyAi.voice.cleanupModel).toBe(
      "claude-haiku-4-5-20251001",
    );
    expect(settings.speechTranscription.assemblyAi.voice.cleanupModelSelection).toBeNull();
    expect(settings.speechTranscription.assemblyAi.voice.advancedMode).toBe(false);
    expect(settings.speechTranscription.assemblyAi.voice.interpretationModel).toBe(
      "claude-haiku-4-5-20251001",
    );
    expect(settings.speechTranscription.assemblyAi.voice.interpretationModelSelection).toBeNull();
    expect(settings.speechTranscription.assemblyAi.apiKey.value).toBe("test-key");
  });

  it("keeps a T3 cleanup model selection in voice settings", () => {
    const voice = decodeVoiceSettings({
      cleanupModelSelection: { instanceId: "codex", model: "gpt-5.6-luna" },
      advancedMode: true,
      interpretationModelSelection: { instanceId: "claude", model: "haiku" },
    });
    expect(voice.cleanupModelSelection).toEqual({
      instanceId: "codex",
      model: "gpt-5.6-luna",
    });
    expect(voice.advancedMode).toBe(true);
    expect(voice.interpretationModelSelection).toEqual({ instanceId: "claude", model: "haiku" });
  });

  it("selects project overrides and inherits the environment otherwise", () => {
    const voice = DEFAULT_ASSEMBLY_AI_VOICE_SETTINGS;
    const override = { ...voice, cleanupMode: "off" as const, advancedMode: true };
    const settings = { voice, projectOverrides: { selected: override } };
    expect(resolveAssemblyAiVoiceSettings(settings, "selected")).toEqual(override);
    expect(resolveAssemblyAiVoiceSettings(settings, "other")).toEqual(voice);
  });

  it("rejects invalid recording controls and inverted pause thresholds", () => {
    for (const settings of [
      { vadThreshold: 1.1 },
      { vadThreshold: NaN },
      { interruptionDelay: 1_001 },
      { minTurnSilence: 2_000, maxTurnSilence: 100 },
      { speechModel: "invented-model" },
      { languageCodes: ["de-DE"] },
      { advancedMode: "true" },
      { interpretationModel: "" },
      { interpretationModelSelection: { instanceId: "codex" } },
    ]) {
      expect(() => decodeVoiceSettings(settings)).toThrow();
    }
  });

  it("bounds the complete dictation and accepts an optional thread", () => {
    const input = {
      projectId: ProjectId.make("voice-project"),
      transcript: "Do not change the API. Actually, update only the implementation.",
    };
    expect(decodeDictation(input)).toEqual(input);
    expect(
      decodeDictation({ ...input, additionalTranscripts: ["First pass", "Second pass"] }),
    ).toMatchObject({ additionalTranscripts: ["First pass", "Second pass"] });
    expect(() => decodeDictation({ ...input, additionalTranscripts: ["Only one"] })).toThrow();
    expect(() =>
      decodeDictation({ ...input, additionalTranscripts: ["a".repeat(16_001), "b"] }),
    ).toThrow();
    expect(() =>
      decodeDictation({
        ...input,
        transcript: "a".repeat(16_001),
      }),
    ).toThrow();
  });
});
