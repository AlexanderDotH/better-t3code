import * as Schema from "effect/Schema";
import { NonNegativeInt, PositiveInt } from "../baseSchemas.ts";
import {
  ProjectIndexId,
  ProjectIndexModelSelection,
  ProjectIndexPath,
  ProjectIndexText,
} from "./common.ts";

const paths = Schema.Array(
  Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(1024)),
).check(Schema.isMaxLength(128));
const model = Schema.optionalKey(Schema.NullOr(ProjectIndexModelSelection));
const usd = Schema.Number.check(Schema.isFinite(), Schema.isGreaterThanOrEqualTo(0));
export const projectIntelligenceSettingsFields = {
  lightweightEnabled: Schema.optionalKey(Schema.Boolean),
  priority: Schema.optionalKey(Schema.Literals(["low", "normal", "high"])),
  maxWorkers: Schema.optionalKey(PositiveInt.check(Schema.isLessThanOrEqualTo(16))),
  excludedPaths: Schema.optionalKey(paths),
  excludedFileTypes: Schema.optionalKey(paths),
  enhanced: Schema.optionalKey(Schema.Boolean),
  summaryModel: model,
  embeddingModel: model,
  rerankingModel: model,
  monthlyTokens: Schema.optionalKey(NonNegativeInt),
  monthlyUsd: Schema.optionalKey(usd),
  autoContext: Schema.optionalKey(Schema.Boolean),
  contextTokens: Schema.optionalKey(PositiveInt.check(Schema.isLessThanOrEqualTo(24000))),
  includeHistory: Schema.optionalKey(Schema.Boolean),
  includeTests: Schema.optionalKey(Schema.Boolean),
  includeConventions: Schema.optionalKey(Schema.Boolean),
  compactionReferences: Schema.optionalKey(Schema.Boolean),
};

export const ProjectIntelligenceRelation = Schema.Literals([
  "contains",
  "declares",
  "imports",
  "calls",
  "renders",
  "reads-state",
  "writes-state",
  "handles-event",
  "invokes-rpc",
  "implements",
  "extends",
  "tested-by",
  "styled-by",
  "persists-to",
  "configured-by",
  "guarded-by",
  "co-changes-with",
  "documents",
  "depends-on",
  "uses",
  "relates-to",
]);
export type ProjectIntelligenceRelation = typeof ProjectIntelligenceRelation.Type;

const evidence = {
  line: Schema.optionalKey(PositiveInt),
  endLine: Schema.optionalKey(PositiveInt),
  confidence: Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
  provenance: Schema.Literals(["compiler", "static", "observed", "inferred", "semantic"]),
  freshness: Schema.Literals(["current", "stale", "unknown"]),
};
const graphId = Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(4608));
export const ProjectIntelligenceNode = Schema.Struct({
  ...evidence,
  id: graphId,
  kind: ProjectIndexId,
  label: ProjectIndexText,
  path: Schema.optionalKey(ProjectIndexPath),
  language: Schema.optionalKey(ProjectIndexId),
  summary: Schema.optionalKey(ProjectIndexText),
  feature: Schema.optionalKey(ProjectIndexText),
  changed: Schema.optionalKey(Schema.Boolean),
  reason: Schema.optionalKey(ProjectIndexText),
  score: Schema.optionalKey(Schema.Number.check(Schema.isFinite())),
});
export type ProjectIntelligenceNode = typeof ProjectIntelligenceNode.Type;
export const ProjectIntelligenceEdge = Schema.Struct({
  ...evidence,
  source: graphId,
  target: graphId,
  kind: ProjectIntelligenceRelation,
  path: ProjectIndexPath,
  line: PositiveInt,
  excerpt: Schema.optionalKey(ProjectIndexText),
});
export type ProjectIntelligenceEdge = typeof ProjectIntelligenceEdge.Type;

export const ProjectIntelligenceDiagnostics = Schema.Struct({
  queued: NonNegativeInt,
  usedTokens: NonNegativeInt,
  usedUsd: usd,
  history: Schema.Array(Schema.Struct({ month: Schema.String, tokens: NonNegativeInt, usd })),
  preview: ProjectIndexText,
  pausedReason: Schema.optionalKey(ProjectIndexText),
  storageBytes: NonNegativeInt,
  nodeCount: Schema.optionalKey(NonNegativeInt),
  edgeCount: Schema.optionalKey(NonNegativeInt),
});
export type ProjectIntelligenceDiagnostics = typeof ProjectIntelligenceDiagnostics.Type;
export const ProjectIntelligenceGraph = Schema.Struct({
  mode: Schema.Literals(["lightweight", "full", "enhanced"]),
  revision: NonNegativeInt,
  nodes: Schema.Array(ProjectIntelligenceNode),
  edges: Schema.Array(ProjectIntelligenceEdge),
  gaps: Schema.Array(ProjectIndexText),
  truncated: Schema.Boolean,
  diagnostics: Schema.optionalKey(ProjectIntelligenceDiagnostics),
});
export type ProjectIntelligenceGraph = typeof ProjectIntelligenceGraph.Type;
export const PROJECT_INTELLIGENCE_OPERATIONS = [
  "feature",
  "trace",
  "similar",
  "tests",
  "conventions",
  "history",
  "gaps",
  "changes",
  "architecture",
] as const;
