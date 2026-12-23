import type {
  EnvironmentId,
  UsageBucket,
  UsageCallKind,
  UsageContextDiagnostics,
  UsageProject,
  UsageSource,
  UsageSpeed,
} from "@t3tools/contracts";

import type { EnvironmentUsage } from "../usageMerge.ts";

export interface ProjectTotals extends UsageProject {
  readonly key: string;
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly totalTokens: number;
}

export interface UsageCallTotals {
  readonly kind: UsageCallKind;
  readonly costUsd: number;
  readonly totalTokens: number;
  readonly records: number;
}

export interface BetterT3MergedUsage {
  readonly calls: readonly UsageCallTotals[];
  readonly contextDiagnostics: UsageContextDiagnostics;
  readonly projects: readonly ProjectTotals[];
  readonly unassignedProjectTokens: number;
  readonly hasUnknownSpeed: boolean;
}

export interface BetterT3UsageFilter {
  readonly speed?: UsageSpeed | undefined;
  readonly keepBucket?: (bucket: UsageBucket, environmentId: EnvironmentId) => boolean;
}

type MutableUsageContextDiagnostics = {
  -readonly [Key in keyof UsageContextDiagnostics]: UsageContextDiagnostics[Key];
};

export const EMPTY_BETTER_T3_USAGE: BetterT3MergedUsage = {
  calls: [],
  contextDiagnostics: {
    nativeForks: 0,
    compactHandoffs: 0,
    totalHandoffChars: 0,
    compactionEvents: 0,
    maxContextTokens: 0,
  },
  projects: [],
  unassignedProjectTokens: 0,
  hasUnknownSpeed: false,
};

export const betterT3SessionCount = (source: UsageSource, speed: UsageSpeed | undefined) =>
  speed === undefined ? source.distinctSessions : (source.distinctSessionsBySpeed?.[speed] ?? 0);

/** The totals upstream does not keep, gathered from the same buckets in the same pass. */
export function betterT3UsageTotals(options: BetterT3UsageFilter | undefined) {
  let unassignedProjectTokens = 0;
  let hasUnknownSpeed = false;
  const projects: ProjectTotals[] = [];
  const projectsByEnvironment = new Map<
    EnvironmentUsage,
    Map<string, ProjectTotals & { totalTokens: number }>
  >();
  const contextDiagnostics: MutableUsageContextDiagnostics = {
    ...EMPTY_BETTER_T3_USAGE.contextDiagnostics,
  };
  const callAccumulator = new Map<
    UsageCallKind,
    { costUsd: number; totalTokens: number; records: number }
  >();

  return {
    includes(bucket: UsageBucket, environmentId: EnvironmentId): boolean {
      if (bucket.speed === undefined) hasUnknownSpeed = true;
      if (options?.speed !== undefined && bucket.speed !== options.speed) return false;
      return options?.keepBucket?.(bucket, environmentId) !== false;
    },
    add(bucket: UsageBucket, environment: EnvironmentUsage, tokens: number) {
      const environmentProjects =
        projectsByEnvironment.get(environment) ??
        new Map<string, ProjectTotals & { totalTokens: number }>();
      projectsByEnvironment.set(environment, environmentProjects);
      if (bucket.project === undefined) {
        unassignedProjectTokens += tokens;
      } else {
        let project = environmentProjects.get(bucket.project.id);
        if (project === undefined) {
          project = {
            ...bucket.project,
            key: JSON.stringify([environment.environmentId, bucket.project.id]),
            environmentId: environment.environmentId,
            environmentLabel: environment.label,
            totalTokens: 0,
          };
          environmentProjects.set(project.id, project);
          projects.push(project);
        }
        project.totalTokens += tokens;
      }

      const callKind = bucket.callKind ?? "unknown";
      const call = callAccumulator.get(callKind) ?? { costUsd: 0, totalTokens: 0, records: 0 };
      call.costUsd += bucket.costUsd;
      call.totalTokens += tokens;
      call.records += bucket.records;
      callAccumulator.set(callKind, call);

      if (bucket.diagnostics !== undefined) {
        contextDiagnostics.nativeForks += bucket.diagnostics.nativeForks;
        contextDiagnostics.compactHandoffs += bucket.diagnostics.compactHandoffs;
        contextDiagnostics.totalHandoffChars += bucket.diagnostics.totalHandoffChars;
        contextDiagnostics.compactionEvents += bucket.diagnostics.compactionEvents;
        contextDiagnostics.maxContextTokens = Math.max(
          contextDiagnostics.maxContextTokens,
          bucket.diagnostics.maxContextTokens,
        );
        if (bucket.diagnostics.instructionChars !== undefined) {
          contextDiagnostics.instructionChars =
            (contextDiagnostics.instructionChars ?? 0) + bucket.diagnostics.instructionChars;
        }
        if (bucket.diagnostics.memoryInjectionChars !== undefined) {
          contextDiagnostics.memoryInjectionChars =
            (contextDiagnostics.memoryInjectionChars ?? 0) +
            bucket.diagnostics.memoryInjectionChars;
        }
        if (bucket.diagnostics.toolSchemaChars !== undefined) {
          contextDiagnostics.toolSchemaChars =
            (contextDiagnostics.toolSchemaChars ?? 0) + bucket.diagnostics.toolSchemaChars;
        }
        if (bucket.diagnostics.subagentResultChars !== undefined) {
          contextDiagnostics.subagentResultChars =
            (contextDiagnostics.subagentResultChars ?? 0) + bucket.diagnostics.subagentResultChars;
        }
        if (bucket.diagnostics.toolDigestChars !== undefined) {
          contextDiagnostics.toolDigestChars =
            (contextDiagnostics.toolDigestChars ?? 0) + bucket.diagnostics.toolDigestChars;
        }
        if (bucket.diagnostics.autoRoutingChars !== undefined) {
          contextDiagnostics.autoRoutingChars =
            (contextDiagnostics.autoRoutingChars ?? 0) + bucket.diagnostics.autoRoutingChars;
        }
      }
    },
    result(): BetterT3MergedUsage {
      return {
        calls: (["root", "subagent", "metadata", "auto-reasoning", "unknown"] as const).map(
          (kind) => ({
            kind,
            ...(callAccumulator.get(kind) ?? { costUsd: 0, totalTokens: 0, records: 0 }),
          }),
        ),
        contextDiagnostics,
        projects: projects.sort(
          (a, b) => b.totalTokens - a.totalTokens || a.title.localeCompare(b.title),
        ),
        unassignedProjectTokens,
        hasUnknownSpeed,
      };
    },
  };
}
