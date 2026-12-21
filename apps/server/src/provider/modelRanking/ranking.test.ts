import { describe, expect, it } from "@effect/vitest";
import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  type ServerProviderModel,
  type VoiceModeSettings,
} from "@t3tools/contracts";

import { openRouterBenchmarkEntries } from "./ModelBenchmarks.ts";
import { normalizeModelId, rankVoiceModels, type ModelBenchmarkSnapshot } from "./ranking.ts";

function model(slug: string): ServerProviderModel {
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
          options: ["low", "medium", "high", "xhigh", "max"].map((id) => ({ id, label: id })),
        },
        { id: "fastMode", label: "Fast", type: "boolean" },
      ],
    },
  };
}

const NOW = Date.parse("2026-12-17T12:00:00.000Z");

function provider(input: {
  readonly instanceId: string;
  readonly driver?: string;
  readonly models: ReadonlyArray<string>;
  readonly auth?: ServerProvider["auth"];
  /** One limit window that resets an hour after `NOW`. */
  readonly usedPercent?: number;
}): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(input.instanceId),
    driver: ProviderDriverKind.make(input.driver ?? input.instanceId),
    enabled: true,
    installed: true,
    version: "1.0.0",
    status: "ready",
    auth: input.auth ?? {
      status: "authenticated",
      type: "max",
      label: "Acme Max Subscription",
    },
    checkedAt: "2026-12-17T12:00:00.000Z",
    models: input.models.map(model),
    slashCommands: [],
    skills: [],
    ...(input.usedPercent === undefined
      ? {}
      : {
          usageLimits: {
            checkedAt: "2026-12-17T12:00:00.000Z",
            windows: [
              {
                id: "session",
                kind: "session" as const,
                label: "Session",
                usedPercent: input.usedPercent,
                resetsAt: "2026-12-17T13:00:00.000Z",
              },
            ],
          },
        }),
  };
}

const settings: VoiceModeSettings = {
  liveModel: "auto",
  providers: {},
  excludedModels: [],
  allowFast: true,
};

const benchmark = (
  id: string,
  speedRank: number,
  codingAgentIndex: number | null,
  completionUsdPerToken: number | null = null,
  intelligenceIndex: number | null = null,
) => ({
  id,
  speedRank,
  codingAgentIndex,
  intelligenceIndex,
  completionUsdPerToken,
  contextTokens: null,
});

const benchmarks: ModelBenchmarkSnapshot = {
  fetchedAtMs: Date.parse("2026-12-17T10:00:00.000Z"),
  entries: [
    benchmark("~acme/swift-latest", 1, null),
    benchmark("acme/swift-5.5", 2, 30, 0.0000005),
    benchmark("acme/mid-5.5", 3, 56, 0.00001),
    benchmark("acme/top-5.5", 4, 58, 0.00002),
    benchmark("acme/lux-5.2", 5, 58, 0.00004),
    benchmark("acme/top-5.5:batch", 6, 60, 0.00001),
    benchmark("zeta/zeta-coder-2", 7, null, 0.000001, 50),
  ],
};

const names = (entries: ReadonlyArray<{ readonly model: string }>) =>
  entries.map((entry) => entry.model);

describe("rankVoiceModels", () => {
  it("classes models by quality, speed and price, and estimates new versions", () => {
    const { ranking, missingBenchmarks } = rankVoiceModels({
      providers: [
        provider({
          instanceId: "acme",
          // A provider may list one slug under two names; it must fill one line, not two.
          models: ["swift-5-5", "swift-5-5", "mid-5-5", "top-5-5", "lux-5-2", "top-6", "brand-new"],
        }),
      ],
      benchmarks,
      settings,
      now: NOW,
    });

    expect(names(ranking.classes.quick)).toEqual(["swift-5-5", "mid-5-5", "top-5-5", "top-6"]);
    expect(names(ranking.classes.standard)).toEqual(["mid-5-5", "top-5-5", "top-6"]);
    // lux-5-2 is no better than top-5-5 and costs twice as much.
    expect(names(ranking.classes.heavy)).toEqual(["top-5-5", "top-6", "mid-5-5"]);
    expect(ranking.classes.heavy[1]).toMatchObject({ quality: 1, qualitySource: "predecessor" });
    expect(ranking.unranked).toMatchObject([{ model: "brand-new", quality: null }]);
    expect(missingBenchmarks).toBe(true);

    expect(ranking.classes.quick[0]?.options).toEqual([
      { id: "effort", value: "low" },
      { id: "fastMode", value: true },
    ]);
    expect(ranking.classes.standard[0]?.options).toEqual([{ id: "effort", value: "medium" }]);
    expect(ranking.classes.heavy[0]?.options).toEqual([{ id: "effort", value: "high" }]);
  });

  it("takes in every signed-in provider, each with a line before any gets a second", () => {
    const { ranking } = rankVoiceModels({
      providers: [
        provider({ instanceId: "acme", models: ["swift-5-5", "top-5-5"] }),
        provider({
          instanceId: "zeta-work",
          driver: "zeta-cli",
          models: ["zeta-coder-2"],
          auth: { status: "authenticated", type: "subscription", plan: { label: "Team" } },
        }),
        provider({
          instanceId: "metered",
          models: ["mid-5-5"],
          auth: { status: "authenticated", type: "api-key", plan: { label: "Paid account" } },
        }),
        provider({ instanceId: "off", models: ["mid-5-5"] }),
        provider({
          instanceId: "signed-out",
          models: ["lux-5-2"],
          auth: { status: "unauthenticated" },
        }),
      ],
      benchmarks,
      settings: { ...settings, providers: { off: false } },
      now: NOW,
    });

    expect(ranking.providers.map((entry) => [entry.providerInstanceId, entry.allowed])).toEqual([
      ["acme", true],
      ["zeta-work", true],
      ["metered", true],
      ["off", false],
    ]);
    expect(names(ranking.classes.quick)).toEqual([
      "swift-5-5",
      "mid-5-5",
      "zeta-coder-2",
      "top-5-5",
    ]);

    const switchedOff = rankVoiceModels({
      providers: [provider({ instanceId: "acme", models: ["swift-5-5", "top-5-5"] })],
      benchmarks,
      settings: { ...settings, excludedModels: ["acme/swift-5-5"] },
      now: NOW,
    }).ranking;
    expect(names(switchedOff.classes.quick)).toEqual(["top-5-5"]);
  });

  it("leads with the account that has the most usage left", () => {
    const providers = [
      provider({ instanceId: "acme", models: ["swift-5-5", "top-5-5"], usedPercent: 70 }),
      provider({
        instanceId: "acme-2",
        driver: "acme",
        models: ["swift-5-5", "top-5-5"],
        usedPercent: 10,
      }),
      // No readable limit: behind the accounts known to have more than a quarter left.
      provider({ instanceId: "metered", models: ["mid-5-5"] }),
      provider({ instanceId: "spent", models: ["top-5-5"], usedPercent: 100 }),
      // No public score for any model: its default still gets a line in the quick class.
      provider({ instanceId: "router", models: ["auto", "auto-beta"], usedPercent: 5 }),
    ];
    const targets = (entries: ReadonlyArray<{ providerInstanceId: string; model: string }>) =>
      entries.map((entry) => `${entry.providerInstanceId}/${entry.model}`);
    const { ranking } = rankVoiceModels({ providers, benchmarks, settings, now: NOW });

    expect(targets(ranking.classes.quick)).toEqual([
      "router/auto",
      "acme-2/swift-5-5",
      "acme/swift-5-5",
      "metered/mid-5-5",
    ]);
    expect(ranking.classes.quick.map((entry) => entry.usageLeftPercent)).toEqual([
      95,
      90,
      30,
      undefined,
    ]);
    expect(ranking.classes.quick[0]).toMatchObject({ quality: null, qualitySource: "none" });
    expect(targets(ranking.classes.standard)).toEqual([
      "acme-2/top-5-5",
      "acme/top-5-5",
      "metered/mid-5-5",
    ]);
    expect(targets(ranking.unranked)).toEqual(["router/auto-beta"]);

    const afterReset = rankVoiceModels({
      providers,
      benchmarks,
      settings,
      now: NOW + 2 * 60 * 60_000,
    }).ranking;
    expect(targets(afterReset.classes.heavy)).toContain("spent/top-5-5");
  });
});

describe("normalizeModelId", () => {
  it.each([
    ["claude-opus-5-5", "anthropic/claude-opus-5.5"],
    ["claude-opus-5-5", "openrouter/anthropic/claude-opus-5.5"],
    ["claude-haiku-5-5", "anthropic/claude-haiku-5.5"],
    ["gpt-6.2-sol", "openai/gpt-6.2-sol"],
    ["gpt-6-luna", "openai/gpt-6-luna"],
    ["gemini-3.8-flash", "google/gemini-3.8-flash"],
    ["glm-5.3-flash", "z-ai/glm-5.3-flash:tee"],
  ])("matches %s with %s", (slug, sourceId) => {
    expect(normalizeModelId(slug)).toBe(normalizeModelId(sourceId));
  });

  it("keeps distinct models apart", () => {
    expect(normalizeModelId("gpt-6-luna")).not.toBe(normalizeModelId("openai/gpt-6-luna-pro"));
    expect(normalizeModelId("claude-opus-5")).not.toBe(
      normalizeModelId("anthropic/claude-opus-5.5"),
    );
  });
});

describe("openRouterBenchmarkEntries", () => {
  it("drops entries a changed shape breaks and keeps every listed model's speed position", () => {
    expect(
      openRouterBenchmarkEntries([
        {
          id: "acme/swift-5.5",
          context_length: 200000,
          pricing: { completion: "0.0000005" },
          benchmarks: { artificial_analysis: { coding_agent_index: 30, intelligence_index: 37 } },
        },
        { name: "no id" },
        { id: "acme/top-5.5", pricing: { completion: "n/a" }, benchmarks: null },
      ]),
    ).toEqual([
      {
        id: "acme/swift-5.5",
        codingAgentIndex: 30,
        intelligenceIndex: 37,
        completionUsdPerToken: 0.0000005,
        contextTokens: 200000,
        speedRank: 1,
      },
      {
        id: "acme/top-5.5",
        codingAgentIndex: null,
        intelligenceIndex: null,
        completionUsdPerToken: null,
        contextTokens: null,
        speedRank: 3,
      },
    ]);
  });
});
