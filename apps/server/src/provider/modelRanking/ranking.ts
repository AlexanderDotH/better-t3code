import * as DateTime from "effect/DateTime";
import type {
  ProviderOptionDescriptor,
  ProviderOptionSelection,
  SelectProviderOptionDescriptor,
  ServerProvider,
  ServerProviderModel,
  VoiceModeSettings,
  VoiceModelQualitySource,
  VoiceModelRanking,
  VoiceModelRankingEntry,
} from "@t3tools/contracts";

import { usageLeftPercent } from "@t3tools/shared/usageLimits";

import { modelSupportsSelectionPurpose } from "../ModelSelectionPurposePolicy.ts";
import { isGeneralSubagentProviderAvailable } from "../../subagents/GeneralSubagentSelection.ts";

/** One model in the benchmark source, in the source's speed order. */
export interface ModelBenchmarkEntry {
  readonly id: string;
  readonly codingAgentIndex: number | null;
  readonly intelligenceIndex: number | null;
  readonly completionUsdPerToken: number | null;
  readonly contextTokens: number | null;
  /** 1 is the fastest measured throughput. */
  readonly speedRank: number;
}

export interface ModelBenchmarkSnapshot {
  readonly fetchedAtMs: number | null;
  readonly entries: ReadonlyArray<ModelBenchmarkEntry>;
}

export const EMPTY_BENCHMARK_SNAPSHOT: ModelBenchmarkSnapshot = { fetchedAtMs: null, entries: [] };

const QUICK_MIN_QUALITY = 0.4;
const STANDARD_MIN_QUALITY = 0.8;
const ENTRIES_PER_CLASS = 4;
/**
 * Where an account without a readable limit sorts: behind every account known to have more than
 * this left, so a plan's included usage is spent before a per-use account is.
 */
const UNKNOWN_USAGE_LEFT = 25;

type VoiceClass = keyof VoiceModelRanking["classes"];
const CLASS_LEVEL: Record<VoiceClass, { readonly name: string; readonly position: number }> = {
  quick: { name: "low", position: 0 },
  standard: { name: "medium", position: 1 },
  heavy: { name: "high", position: 2 },
};

/**
 * Lower-case, drop router and vendor prefixes and `:variant` suffixes, and treat `.`, `_` and
 * `-` alike, so `claude-opus-5-5` meets `openrouter/anthropic/claude-opus-5.5`.
 */
export function normalizeModelId(id: string): string {
  const last = id.trim().toLowerCase().split("/").at(-1) ?? "";
  return (last.split(":")[0] ?? "")
    .replace(/[._\s]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

function familyAndVersion(key: string): {
  readonly family: string;
  readonly version: ReadonlyArray<number>;
} {
  const tokens = key.split("-");
  return {
    family: tokens.filter((token) => !/^\d+$/.test(token)).join("-"),
    version: tokens.filter((token) => /^\d+$/.test(token)).map(Number),
  };
}

function compareVersions(left: ReadonlyArray<number>, right: ReadonlyArray<number>): number {
  for (let index = 0; index < Math.max(left.length, right.length); index++) {
    const difference = (left[index] ?? -1) - (right[index] ?? -1);
    if (difference !== 0) return difference;
  }
  return 0;
}

const hasScore = (entry: ModelBenchmarkEntry) =>
  entry.codingAgentIndex !== null || entry.intelligenceIndex !== null;

/** `~` aliases and `:` variants repeat a base model; two bases with one name are ambiguous. */
function indexBenchmarks(
  entries: ReadonlyArray<ModelBenchmarkEntry>,
): ReadonlyMap<string, ModelBenchmarkEntry | "ambiguous"> {
  const index = new Map<string, ModelBenchmarkEntry | "ambiguous">();
  for (const entry of entries) {
    if (entry.id.startsWith("~") || entry.id.includes(":")) continue;
    const key = normalizeModelId(entry.id);
    if (key.length === 0) continue;
    index.set(key, index.has(key) ? "ambiguous" : entry);
  }
  return index;
}

/** The source's entry for a provider model slug, when exactly one matches. */
export function findBenchmark(
  snapshot: ModelBenchmarkSnapshot,
  slug: string,
): ModelBenchmarkEntry | undefined {
  const entry = indexBenchmarks(snapshot.entries).get(normalizeModelId(slug));
  return entry === "ambiguous" ? undefined : entry;
}

function findPredecessor(
  key: string,
  index: ReadonlyMap<string, ModelBenchmarkEntry | "ambiguous">,
): ModelBenchmarkEntry | undefined {
  const own = familyAndVersion(key);
  if (own.version.length === 0) return undefined;
  let best: { entry: ModelBenchmarkEntry; version: ReadonlyArray<number> } | undefined;
  for (const [candidateKey, entry] of index) {
    if (entry === "ambiguous" || !hasScore(entry)) continue;
    const candidate = familyAndVersion(candidateKey);
    if (candidate.family !== own.family || candidate.version.length === 0) continue;
    if (compareVersions(candidate.version, own.version) >= 0) continue;
    if (best === undefined || compareVersions(candidate.version, best.version) > 0) {
      best = { entry, version: candidate.version };
    }
  }
  return best?.entry;
}

function reasoningDescriptor(
  model: ServerProviderModel,
): SelectProviderOptionDescriptor | undefined {
  return model.capabilities?.optionDescriptors?.find(
    (descriptor): descriptor is SelectProviderOptionDescriptor =>
      descriptor.type === "select" &&
      (descriptor.role === "reasoning" ||
        descriptor.id === "reasoningEffort" ||
        descriptor.id === "effort" ||
        descriptor.id === "variant"),
  );
}

const NOT_A_LEVEL = /^(none|off|disabled|minimal|default|auto)$/i;

/** The model's own reasoning levels, lowest first, without "off"-like choices. */
function realReasoningLevels(model: ServerProviderModel) {
  const descriptor = reasoningDescriptor(model);
  if (descriptor === undefined) return undefined;
  const levels = descriptor.options
    .map((option) => option.id)
    .filter((id) => !NOT_A_LEVEL.test(id));
  return levels.length === 0 ? undefined : { id: descriptor.id, levels };
}

export function suggestedReasoningOption(
  model: ServerProviderModel,
  voiceClass: VoiceClass,
): ProviderOptionSelection | undefined {
  const real = realReasoningLevels(model);
  if (real === undefined) return undefined;
  const { name, position } = CLASS_LEVEL[voiceClass];
  const value =
    real.levels.find((level) => level.toLowerCase() === name) ??
    real.levels[Math.min(position, real.levels.length - 1)]!;
  return { id: real.id, value };
}

/** A boolean `fastMode`, or the first `serviceTier` above the default one. */
export function fastOption(model: ServerProviderModel): ProviderOptionSelection | undefined {
  const descriptors: ReadonlyArray<ProviderOptionDescriptor> =
    model.capabilities?.optionDescriptors ?? [];
  for (const descriptor of descriptors) {
    if (descriptor.type === "boolean" && descriptor.id === "fastMode") {
      return { id: descriptor.id, value: true };
    }
    if (descriptor.type === "select" && descriptor.id === "serviceTier") {
      const defaultIndex = descriptor.options.findIndex(
        (option) =>
          option.isDefault === true ||
          option.id === "default" ||
          option.id === descriptor.currentValue,
      );
      const faster = defaultIndex < 0 ? undefined : descriptor.options[defaultIndex + 1];
      if (faster !== undefined) return { id: descriptor.id, value: faster.id };
    }
  }
  return undefined;
}

interface Candidate {
  readonly provider: ServerProvider;
  readonly model: ServerProviderModel;
  readonly quality: number | null;
  readonly qualitySource: VoiceModelQualitySource;
  readonly speedRank: number | null;
  readonly price: number | null;
  /** Percent of the tightest limit for this model still left; null when none is reported. */
  readonly usageLeft: number | null;
}

interface RankVoiceModelsInput {
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly benchmarks: ModelBenchmarkSnapshot;
  readonly settings: VoiceModeSettings;
  /** Epoch milliseconds, to tell a limit window that has reset from one still running. */
  readonly now: number;
}

interface RankVoiceModelsResult {
  readonly ranking: VoiceModelRanking;
  /** A taking-part model has no entry in the benchmark data, so a newer copy may know it. */
  readonly missingBenchmarks: boolean;
}

export function rankVoiceModels(input: RankVoiceModelsInput): RankVoiceModelsResult {
  const available = input.providers.filter(isGeneralSubagentProviderAvailable);
  // Every provider the user set up takes part; the setting only switches one off.
  const providers = available.map((provider) => ({
    providerInstanceId: provider.instanceId,
    displayName: provider.displayName ?? provider.driver,
    allowed: input.settings.providers[provider.instanceId] ?? true,
    defaultAllowed: true,
  }));
  const excluded = new Set(input.settings.excludedModels);
  // A provider can list one slug under two names; the second would repeat the first's target.
  const listed = new Set<string>();
  const participating = available
    .filter(
      (provider) =>
        providers.find((entry) => entry.providerInstanceId === provider.instanceId)?.allowed,
    )
    .flatMap((provider) =>
      provider.models
        .filter((model) => {
          const key = `${provider.instanceId}/${model.slug}`;
          if (!modelSupportsSelectionPurpose(model, "agent") || excluded.has(key)) return false;
          if (listed.has(key)) return false;
          listed.add(key);
          return true;
        })
        .map((model) => ({ provider, model })),
    );

  const index = indexBenchmarks(input.benchmarks.entries);
  const matched = participating.map((item) => {
    const key = normalizeModelId(item.model.slug);
    const direct = index.get(key);
    const entry = direct === "ambiguous" ? undefined : direct;
    return {
      ...item,
      entry: entry !== undefined && hasScore(entry) ? entry : undefined,
      speedRank: entry?.speedRank ?? null,
      price: entry?.completionUsdPerToken ?? null,
      predecessor: entry !== undefined && hasScore(entry) ? undefined : findPredecessor(key, index),
      missing: direct === undefined,
    };
  });
  const best = (pick: (entry: ModelBenchmarkEntry) => number | null) =>
    Math.max(0, ...matched.map((item) => (item.entry ? (pick(item.entry) ?? 0) : 0)));
  const bestCoding = best((entry) => entry.codingAgentIndex);
  const bestIntelligence = best((entry) => entry.intelligenceIndex);
  const qualityOf = (entry: ModelBenchmarkEntry): number | null => {
    if (entry.codingAgentIndex !== null && bestCoding > 0) {
      return Math.min(1, entry.codingAgentIndex / bestCoding);
    }
    if (entry.intelligenceIndex !== null && bestIntelligence > 0) {
      return Math.min(1, entry.intelligenceIndex / bestIntelligence);
    }
    return null;
  };
  const sourceOf = (entry: ModelBenchmarkEntry): VoiceModelQualitySource =>
    entry.codingAgentIndex !== null && bestCoding > 0 ? "coding-agent-index" : "intelligence-index";

  const candidates: ReadonlyArray<Candidate> = matched.map((item) => {
    const usageLeft = usageLeftPercent(item.provider, input.now, item.model.slug);
    if (item.entry !== undefined) {
      const quality = qualityOf(item.entry);
      return {
        provider: item.provider,
        model: item.model,
        quality,
        qualitySource: quality === null ? "none" : sourceOf(item.entry),
        speedRank: item.speedRank,
        price: item.price,
        usageLeft,
      };
    }
    const estimate = item.predecessor === undefined ? null : qualityOf(item.predecessor);
    return {
      provider: item.provider,
      model: item.model,
      quality: estimate,
      qualitySource: estimate === null ? "none" : "predecessor",
      // An unscored name can match a stranger's entry (a router called "auto"), speed included.
      speedRank: estimate === null ? null : item.speedRank,
      price: null,
      usageLeft,
    };
  });

  const kept = candidates.filter(
    (candidate) =>
      candidate.quality !== null &&
      !candidates.some(
        (other) =>
          other !== candidate &&
          other.provider.instanceId === candidate.provider.instanceId &&
          other.quality !== null &&
          other.quality >= candidate.quality! &&
          other.price !== null &&
          candidate.price !== null &&
          other.price < candidate.price &&
          other.price <= candidate.price / 2,
      ),
  );
  // A router or a local model has no public score. Its provider would never be picked, so the
  // provider's default model joins the quick class, where a wrong pick costs least.
  const scored = new Set(kept.map((candidate) => candidate.provider.instanceId));
  const unscoredDefaults = available.flatMap((provider) => {
    if (scored.has(provider.instanceId)) return [];
    const own = candidates.filter((candidate) => candidate.provider === provider);
    const fallback = own.find((candidate) => candidate.model.isDefault === true) ?? own[0];
    return fallback === undefined ? [] : [fallback];
  });
  // `Infinity - Infinity` is NaN, which would leave two unmeasured models unordered.
  const bySpeed = (left: Candidate, right: Candidate) =>
    left.speedRank === right.speedRank
      ? 0
      : (left.speedRank ?? Number.POSITIVE_INFINITY) -
        (right.speedRank ?? Number.POSITIVE_INFINITY);
  /**
   * The account with the most usage left leads, and each provider's first model comes before any
   * provider's second, so the first line is the one to take and every provider stays in reach.
   */
  const pick = (
    pool: ReadonlyArray<Candidate>,
    order: (left: Candidate, right: Candidate) => number,
  ) => {
    const sorted = pool
      .filter((candidate) => candidate.usageLeft !== 0)
      .toSorted(
        (left, right) =>
          (right.usageLeft ?? UNKNOWN_USAGE_LEFT) - (left.usageLeft ?? UNKNOWN_USAGE_LEFT) ||
          order(left, right),
      );
    const leading = new Set<Candidate>();
    const seen = new Set<string>();
    for (const candidate of sorted) {
      if (!seen.has(candidate.provider.instanceId)) leading.add(candidate);
      seen.add(candidate.provider.instanceId);
    }
    return [...leading, ...sorted.filter((candidate) => !leading.has(candidate))].slice(
      0,
      ENTRIES_PER_CLASS,
    );
  };
  const toEntry = (candidate: Candidate, voiceClass: VoiceClass | null): VoiceModelRankingEntry => {
    const reasoning =
      voiceClass === null ? undefined : suggestedReasoningOption(candidate.model, voiceClass);
    const fast =
      voiceClass === "quick" && input.settings.allowFast ? fastOption(candidate.model) : undefined;
    return {
      providerInstanceId: candidate.provider.instanceId,
      providerName: candidate.provider.displayName ?? candidate.provider.driver,
      model: candidate.model.slug,
      label: candidate.model.name,
      quality: candidate.quality,
      qualitySource: candidate.qualitySource,
      speedRank: candidate.speedRank,
      ...(candidate.usageLeft === null
        ? {}
        : { usageLeftPercent: Math.round(candidate.usageLeft) }),
      options: [...(reasoning ? [reasoning] : []), ...(fast ? [fast] : [])],
    };
  };
  const atLeast = (minimum: number) => kept.filter((candidate) => candidate.quality! >= minimum);

  return {
    ranking: {
      fetchedAt:
        input.benchmarks.fetchedAtMs === null
          ? null
          : DateTime.formatIso(DateTime.makeUnsafe(input.benchmarks.fetchedAtMs)),
      classes: {
        quick: pick([...atLeast(QUICK_MIN_QUALITY), ...unscoredDefaults], bySpeed).map(
          (candidate) => toEntry(candidate, "quick"),
        ),
        standard: pick(atLeast(STANDARD_MIN_QUALITY), bySpeed).map((candidate) =>
          toEntry(candidate, "standard"),
        ),
        heavy: pick(
          atLeast(STANDARD_MIN_QUALITY),
          (left, right) => right.quality! - left.quality! || bySpeed(left, right),
        ).map((candidate) => toEntry(candidate, "heavy")),
      },
      unranked: candidates
        .filter((candidate) => candidate.quality === null && !unscoredDefaults.includes(candidate))
        .map((candidate) => toEntry(candidate, null)),
      providers,
    },
    missingBenchmarks: matched.some((item) => item.missing),
  };
}
