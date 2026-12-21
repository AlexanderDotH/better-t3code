import { describe, expect, it } from "@effect/vitest";
import {
  ProviderDriverKind,
  ProviderInstanceId,
  T3_AUTO_REASONING_OPTION_ID,
  type ModelSelection,
  type ServerProvider,
  type ServerProviderModel,
  type VoiceModeSettings,
  type VoiceModelRankingEntry,
} from "@t3tools/contracts";

import { planVoiceLiveSelection, type VoiceContextUsage } from "./VoiceLiveModelPreparation.ts";

const instanceId = ProviderInstanceId.make("acme");

function model(slug: string, fastMode: boolean): ServerProviderModel {
  return {
    slug,
    name: slug,
    isCustom: false,
    capabilities: {
      optionDescriptors: [
        {
          id: "effort",
          label: "Effort",
          type: "select",
          options: ["low", "medium", "high"].map((id) => ({ id, label: id })),
        },
        ...(fastMode ? [{ id: "fastMode", label: "Fast", type: "boolean" as const }] : []),
      ],
    },
  };
}

const provider: ServerProvider = {
  instanceId,
  driver: ProviderDriverKind.make("acme"),
  enabled: true,
  installed: true,
  version: "1.0.0",
  status: "ready",
  auth: { status: "authenticated" },
  checkedAt: "2026-12-17T12:00:00.000Z",
  models: [model("acme-large", true), model("acme-small", false)],
  slashCommands: [],
  skills: [],
};

const quick: ReadonlyArray<VoiceModelRankingEntry> = [
  {
    providerInstanceId: ProviderInstanceId.make("other"),
    providerName: "Other",
    model: "other-fast",
    label: "Other fast",
    quality: 0.6,
    qualitySource: "coding-agent-index",
    speedRank: 1,
    options: [],
  },
  {
    providerInstanceId: instanceId,
    providerName: "Acme",
    model: "acme-small",
    label: "Acme small",
    quality: 0.5,
    qualitySource: "coding-agent-index",
    speedRank: 2,
    options: [],
  },
];

const chatSelection: ModelSelection = {
  instanceId,
  model: "acme-large",
  options: [
    { id: T3_AUTO_REASONING_OPTION_ID, value: true },
    { id: "effort", value: "high" },
    { id: "fastMode", value: true },
  ],
};

const settings: VoiceModeSettings = {
  liveModel: "auto",
  providers: {},
  excludedModels: [],
  allowFast: true,
};

// acme-small's window is known only to the benchmark source.
const benchmarks = {
  fetchedAtMs: null,
  entries: [
    {
      id: "acme/acme-small",
      codingAgentIndex: 30,
      intelligenceIndex: null,
      completionUsdPerToken: null,
      contextTokens: 100_000,
      speedRank: 1,
    },
  ],
};

const plan = (
  overrides: Partial<VoiceModeSettings> = {},
  usage: VoiceContextUsage = { type: "known", usedTokens: 10_000, sessionWindowTokens: 200_000 },
) =>
  planVoiceLiveSelection({
    chatSelection,
    provider,
    settings: { ...settings, ...overrides },
    quick,
    usage,
    benchmarks,
  });

const chatAtLowReasoning: ModelSelection = {
  instanceId,
  model: "acme-large",
  options: [
    { id: "fastMode", value: true },
    { id: "effort", value: "low" },
  ],
};

describe("planVoiceLiveSelection", () => {
  it("picks the fastest quick model on the run's own instance at manual low reasoning", () => {
    expect(plan()).toEqual({
      // acme-small offers no fast option, so the chat's fastMode is dropped.
      live: { instanceId, model: "acme-small", options: [{ id: "effort", value: "low" }] },
      fallback: chatAtLowReasoning,
    });
  });

  it("keeps a native voice recording on the model that accepts it", () => {
    const selection = planVoiceLiveSelection({
      chatSelection,
      provider,
      settings,
      quick,
      benchmarks,
      usage: { type: "none" },
      attachments: [{ mimeType: "audio/wav" }],
    });
    expect(selection).toEqual(plan({ liveModel: "chat" }));
  });

  it("keeps the chat's model when the conversation may not fit", () => {
    expect(plan({}, { type: "unknown" }).live).toBeNull();
    expect(
      plan({}, { type: "known", usedTokens: 180_000, sessionWindowTokens: 200_000 }).live,
    ).toBeNull();
    expect(plan({}, { type: "none" }).live?.model).toBe("acme-small");
  });

  it("lets the chat's agent orchestrate with its own reasoning level and options", () => {
    expect(plan({ liveModel: "chat" })).toEqual({
      live: null,
      fallback: {
        instanceId,
        model: "acme-large",
        options: [
          { id: "effort", value: "high" },
          { id: "fastMode", value: true },
        ],
      },
    });
  });

  it("uses a fixed live model only on the run's instance", () => {
    expect(
      plan({ liveModel: { instanceId: ProviderInstanceId.make("other"), model: "x" } }).live,
    ).toMatchObject({ model: "acme-small" });
    expect(plan({ liveModel: { instanceId, model: "acme-large" } })).toEqual({
      live: null,
      fallback: {
        instanceId,
        model: "acme-large",
        options: [
          { id: "effort", value: "low" },
          { id: "fastMode", value: true },
        ],
      },
    });
  });
});
