import {
  DEEP_PLAN_MAX_PARALLELISM,
  type DeepPlanStep,
  type ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import type { InterfaceTranslator } from "@t3tools/shared/interfaceLanguage";

export type PlanSubagentCount = number;
export type PlanParallelismReviewStatus = "idle" | "reviewing" | "ready" | "fallback";

export type PlanImplementationStrategy =
  | { readonly kind: "standard" }
  | { readonly kind: "subagents"; readonly count: PlanSubagentCount };

export interface PlanImplementationSuggestion {
  readonly strategy: Extract<PlanImplementationStrategy, { readonly kind: "subagents" }>;
  readonly supportedCounts: ReadonlyArray<PlanSubagentCount>;
}

export interface BuildPlanImplementationPromptOptions {
  readonly strategy: PlanImplementationStrategy;
  readonly provider?: ServerProvider;
}

const EXCLUDED_SECTION_TITLES = new Set([
  "summary",
  "assumptions",
  "defaults",
  "non goals",
  "out of scope",
]);

interface MarkdownFence {
  readonly marker: "`" | "~";
  readonly length: number;
}

function parseFenceOpening(line: string): MarkdownFence | null {
  const match = line.match(/^\s{0,3}(`{3,}|~{3,})/);
  const fence = match?.[1];
  if (!fence) return null;
  const marker = fence[0];
  if (marker !== "`" && marker !== "~") return null;
  return { marker, length: fence.length };
}

function closesFence(line: string, fence: MarkdownFence): boolean {
  const trimmed = line.trim();
  return (
    trimmed.length >= fence.length &&
    ![...trimmed].some((character) => character !== fence.marker) &&
    line.length - line.trimStart().length <= 3
  );
}

function normalizeSectionTitle(title: string): string {
  return title
    .replace(/\s+#+\s*$/, "")
    .replace(/[*_`]/g, "")
    .trim()
    .toLowerCase()
    .replace(/[-–—_]+/g, " ")
    .replace(/\s+/g, " ");
}

function parseHeading(line: string): { readonly level: number; readonly title: string } | null {
  const match = line.match(/^\s{0,3}(#{1,6})[ \t]+(.+?)\s*$/);
  const marker = match?.[1];
  const title = match?.[2];
  return marker && title ? { level: marker.length, title: normalizeSectionTitle(title) } : null;
}

function listItemIndent(line: string): number | null {
  const match = line.match(/^([ \t]*)(?:[-+*]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?\S/);
  const indentation = match?.[1];
  if (indentation === undefined) return null;
  return [...indentation].reduce((width, character) => width + (character === "\t" ? 4 : 1), 0);
}

export function estimatePlanImplementationWorkUnits(planMarkdown: string): number {
  let eligibleHeadingCount = 0;
  let topLevelListItemCount = 0;
  let excludedSectionLevel: number | null = null;
  let activeListIndent: number | null = null;
  let fence: MarkdownFence | null = null;

  for (const line of planMarkdown.split(/\r?\n/)) {
    if (fence) {
      if (closesFence(line, fence)) {
        fence = null;
        activeListIndent = null;
      }
      continue;
    }

    fence = parseFenceOpening(line);
    if (fence) {
      activeListIndent = null;
      continue;
    }

    const heading = parseHeading(line);
    if (heading) {
      activeListIndent = null;
      if (excludedSectionLevel !== null && heading.level > excludedSectionLevel) continue;
      excludedSectionLevel = null;
      if (EXCLUDED_SECTION_TITLES.has(heading.title)) {
        excludedSectionLevel = heading.level;
        continue;
      }
      if (heading.level === 2 || heading.level === 3) eligibleHeadingCount += 1;
      continue;
    }

    if (excludedSectionLevel !== null) continue;
    const indent = listItemIndent(line);
    if (indent === null) {
      if (line.trim().length > 0) activeListIndent = null;
      continue;
    }
    if (activeListIndent === null || indent < activeListIndent) {
      activeListIndent = indent;
      topLevelListItemCount += 1;
      continue;
    }
    if (indent === activeListIndent) topLevelListItemCount += 1;
  }

  return Math.max(1, eligibleHeadingCount, topLevelListItemCount);
}

const REASONING_TIME_FACTORS: Readonly<Record<string, number>> = {
  none: 0.75,
  minimal: 0.75,
  low: 0.85,
  medium: 1,
  high: 1.25,
  xhigh: 1.5,
  max: 1.5,
  ultra: 1.75,
  ultrathink: 1.75,
};
const PLAN_MINUTES_PER_WORK_UNIT = 3;

export function estimatePlanExecutionTime(input: {
  readonly planMarkdown: string;
  readonly effort: unknown;
  readonly speed: unknown;
}) {
  const workUnits = estimatePlanImplementationWorkUnits(input.planMarkdown);
  const fast = input.speed === true || input.speed === "priority" || input.speed === "fast";
  const factor =
    (typeof input.effort === "string" ? (REASONING_TIME_FACTORS[input.effort] ?? 1) : 1) *
    (fast ? 0.85 : input.speed === "flex" ? 1.25 : 1);
  // Uncalibrated estimate; tool and test time still apply in fast mode.
  const baseline = workUnits * PLAN_MINUTES_PER_WORK_UNIT * factor;
  return {
    workUnits,
    fast,
    minMinutes: Math.max(2, Math.round(baseline * 0.6)),
    maxMinutes: Math.max(5, Math.round(baseline * 1.8)),
  };
}

const MINUTES_PER_HOUR = 60;
const MINUTES_PER_DAY = 24 * MINUTES_PER_HOUR;

export function formatPlanExecutionDuration(
  estimate: { readonly minMinutes: number; readonly maxMinutes: number },
  translator: InterfaceTranslator,
): string {
  const { divisor, messageKey } =
    estimate.maxMinutes >= MINUTES_PER_DAY
      ? { divisor: MINUTES_PER_DAY, messageKey: "chat.planEstimate.durationDays" as const }
      : estimate.maxMinutes >= MINUTES_PER_HOUR
        ? { divisor: MINUTES_PER_HOUR, messageKey: "chat.planEstimate.durationHours" as const }
        : { divisor: 1, messageKey: "chat.planEstimate.duration" as const };
  return translator.message(messageKey, {
    min: translator.number(estimate.minMinutes / divisor, { maximumFractionDigits: 1 }),
    max: translator.number(estimate.maxMinutes / divisor, { maximumFractionDigits: 1 }),
  });
}

function planSubagentCeiling(
  provider: ServerProvider | null | undefined,
): PlanSubagentCount | null {
  if (!provider?.enabled || !provider.installed || provider.availability === "unavailable") {
    return null;
  }
  const capability = provider.nativeSubagents;
  if (!capability || capability.toolName.trim().length === 0) return null;
  const ceiling = Math.floor(capability.maxRecommendedSubagents);
  return ceiling < 2 ? null : (ceiling as PlanSubagentCount);
}

function getSupportedPlanSubagentCounts(
  provider: ServerProvider | null | undefined,
): ReadonlyArray<PlanSubagentCount> {
  const ceiling = planSubagentCeiling(provider);
  return ceiling === null ? [] : Array.from({ length: ceiling - 1 }, (_, index) => index + 2);
}

type DeepPlanStepDependencies = Pick<DeepPlanStep, "id" | "dependencies">;

// Lanes beyond the widest dependency level would only wait on unverified steps.
// DeepPlanDocument already rejects unknown dependencies and cycles.
function suggestDeepPlanLaneCount(steps: ReadonlyArray<DeepPlanStepDependencies>): number {
  const byId = new Map(steps.map((step) => [step.id, step]));
  const levels = new Map<string, number>();
  const levelOf = (step: DeepPlanStepDependencies): number => {
    const known = levels.get(step.id);
    if (known !== undefined) return known;
    const level = Math.max(
      0,
      ...step.dependencies.map((id) => {
        const dependency = byId.get(id);
        return dependency ? levelOf(dependency) + 1 : 0;
      }),
    );
    levels.set(step.id, level);
    return level;
  };
  const widths = new Map<number, number>();
  for (const step of steps) {
    const level = levelOf(step);
    widths.set(level, (widths.get(level) ?? 0) + 1);
  }
  return Math.min(Math.max(1, ...widths.values()), DEEP_PLAN_MAX_PARALLELISM);
}

export function resolvePlanImplementationSuggestion(input: {
  readonly featureEnabled: boolean;
  readonly planMarkdown: string;
  readonly provider: ServerProvider | null | undefined;
  readonly reviewedSubagentCount?: number | null;
  readonly deepPlanSteps?: ReadonlyArray<DeepPlanStepDependencies>;
}): PlanImplementationSuggestion | null {
  if (input.deepPlanSteps !== undefined) {
    const count = suggestDeepPlanLaneCount(input.deepPlanSteps);
    if (count < 2) return null;
    return {
      strategy: { kind: "subagents", count },
      supportedCounts: Array.from(
        { length: DEEP_PLAN_MAX_PARALLELISM - 1 },
        (_, index) => index + 2,
      ),
    };
  }
  if (!input.featureEnabled) return null;
  const supportedCounts = getSupportedPlanSubagentCounts(input.provider);
  const ceiling = supportedCounts.at(-1);
  if (ceiling === undefined) return null;
  const reviewedSubagentCount = input.reviewedSubagentCount;
  const workUnitCount =
    typeof reviewedSubagentCount === "number" &&
    Number.isInteger(reviewedSubagentCount) &&
    reviewedSubagentCount >= 2
      ? reviewedSubagentCount
      : estimatePlanImplementationWorkUnits(input.planMarkdown);
  const count = Math.max(2, Math.min(workUnitCount, ceiling)) as PlanSubagentCount;
  return { strategy: { kind: "subagents", count }, supportedCounts };
}

function buildStandardPlanImplementationPrompt(planMarkdown: string): string {
  return `PLEASE IMPLEMENT THIS PLAN:\n${planMarkdown.trim()}`;
}

function buildSubagentPlanImplementationPrompt(input: {
  readonly planMarkdown: string;
  readonly count: PlanSubagentCount;
  readonly toolName: string;
}): string {
  const { count, toolName } = input;
  // oxlint-disable-next-line t3code/no-untranslated-copy -- prompt sent to the agent
  return `PLEASE IMPLEMENT THIS COMPLETE PLAN USING EXACTLY ${count} SUBAGENTS.

EXECUTION CONTRACT:
- Before modifying files, decompose the complete plan into exactly ${count} concrete, non-overlapping workstreams.
- Use the provider's native \`${toolName}\` tool to spawn exactly ${count} direct child subagents in one parallel batch. Do not spawn fewer or more.
- Give every subagent meaningful implementation or verification work and explicit ownership. Do not create dummy or duplicate tasks.
- Subagents must not spawn additional agents.
- The parent agent owns shared-file integration, conflict resolution, unfinished work, and final verification.
- Wait for every subagent, use their results, integrate the complete plan, and run every specified acceptance check.
- Do not report completion while any plan item remains unfinished.
- If \`${toolName}\` is unavailable or exactly ${count} subagents cannot be started, STOP before modifying files and report the blocker. Do not silently fall back to serial implementation.

PLAN:
${input.planMarkdown.trim()}`;
}

export function buildPlanImplementationPrompt(
  planMarkdown: string,
  options?: BuildPlanImplementationPromptOptions,
): string {
  const strategy = options?.strategy ?? { kind: "standard" };
  if (strategy.kind === "standard") return buildStandardPlanImplementationPrompt(planMarkdown);

  const capability = options?.provider?.nativeSubagents;
  if (!capability) throw new Error("Selected provider does not support native subagents");
  const supportedCounts = getSupportedPlanSubagentCounts(options.provider);
  if (!supportedCounts.includes(strategy.count)) {
    const ceiling = supportedCounts.at(-1);
    if (ceiling !== undefined) {
      throw new Error(`Selected provider supports at most ${ceiling} subagents`);
    }
    throw new Error("Selected provider does not support native subagents");
  }
  return buildSubagentPlanImplementationPrompt({
    planMarkdown,
    count: strategy.count,
    toolName: capability.toolName,
  });
}

export type PlanImplementationDispatchResolution =
  | {
      readonly _tag: "Ready";
      readonly prompt: string;
    }
  | {
      readonly _tag: "Blocked";
      readonly error: string;
    };

function formatPlanImplementationDispatchError(error: unknown): string {
  const detail =
    error instanceof Error ? error.message : "Selected provider cannot use native subagents";
  return [
    "Parallel plan implementation is no longer available for the selected provider.",
    `${detail}.`,
    "Choose Implement normally or select a provider with native subagent support.",
  ].join(" ");
}

export function resolvePlanImplementationDispatch(input: {
  readonly planMarkdown: string;
  readonly strategy: PlanImplementationStrategy;
  readonly selectedProviderInstanceId: ProviderInstanceId;
  readonly providerStatuses: ReadonlyArray<ServerProvider>;
}): PlanImplementationDispatchResolution {
  const selectedProvider = input.providerStatuses.find(
    (provider) => provider.instanceId === input.selectedProviderInstanceId,
  );

  try {
    return {
      _tag: "Ready",
      prompt: buildPlanImplementationPrompt(input.planMarkdown, {
        strategy: input.strategy,
        ...(selectedProvider ? { provider: selectedProvider } : {}),
      }),
    };
  } catch (error) {
    return {
      _tag: "Blocked",
      error: formatPlanImplementationDispatchError(error),
    };
  }
}

export * from "./planParallelismReview.ts";
