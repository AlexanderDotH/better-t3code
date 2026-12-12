import {
  OrchestrationV2CompactionReferences,
  type OrchestrationV2ContextCompactionCheckpoint,
  type OrchestrationV2ContextHandoff,
  type ProjectIndexQueryResultV1,
  type ProjectIndexStatusV1,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { PROJECT_INDEX_AUTOMATIC_QUERY_TIMEOUT_MS } from "../projectIndexing/integration/ProjectIndexTurnContext.ts";
import type { ProjectContextQuery } from "../projectIndexing/query/ProjectContextQuery.ts";
import type { ProjectIndexingRuntimeShape } from "../projectIndexing/runtime/ProjectIndexingRuntimeService.ts";
import type { ContextCompactionSource } from "./ContextCompactionEngine.ts";

const decode = Schema.decodeUnknownOption(OrchestrationV2CompactionReferences);

function captureCandidates(status: ProjectIndexStatusV1, result: ProjectIndexQueryResultV1) {
  if (
    result.scope.scopeId !== status.scope.scopeId ||
    result.scope.workspaceFingerprint !== status.scope.workspaceFingerprint ||
    result.revision !== status.revision
  )
    return [];
  const nodes = result.intelligence?.nodes ?? [];
  const related = new Set(
    result.intelligence?.edges.flatMap((edge) =>
      edge.freshness === "current" &&
      (edge.kind === "tested-by" || edge.kind === "documents" || edge.kind === "depends-on")
        ? [edge.target, edge.source]
        : [],
    ) ?? [],
  );
  const current = nodes.filter(
    (node) =>
      node.freshness === "current" &&
      node.id.length <= 512 &&
      (status.settings.includeTests !== false || node.kind !== "test") &&
      (status.settings.includeConventions !== false || node.kind !== "rule"),
  );
  return [
    ...current
      .filter(
        (node) =>
          node.kind === "feature" ||
          node.kind === "architecture" ||
          node.kind === "rule" ||
          node.changed,
      )
      .slice(0, 3),
    ...current.filter((node) => related.has(node.id)).slice(0, 4),
    ...current,
  ].map((node) => node.id);
}

/** Load references in the background. A missing, slow or broken index cannot poison a valid summary. */
export const captureProjectReferences = (
  query: ProjectContextQuery["Service"],
  index: Pick<ProjectIndexingRuntimeShape, "getStatus">,
) =>
  Effect.fn("ContextCompaction.captureProjectReferences")(
    function* (source: ContextCompactionSource, summary: string) {
      if (!source.projectId) return undefined;
      const scope = { projectId: source.projectId, threadId: source.threadId };
      const status = yield* index.getStatus(scope);
      if (status.settings.compactionReferences === false || status.settings.autoContext === false)
        return undefined;
      const text = [source.messages.findLast((message) => message.role === "user")?.text, summary]
        .filter(Boolean)
        .join("\n")
        .trim()
        .slice(0, 8000);
      if (!text) return undefined;
      const input = { ...scope, includeGraph: true, limit: 16, maxTokens: 4000 };
      const [task, changes] = yield* Effect.all(
        [
          query.query({ ...input, operation: "task", text }),
          query
            .query({ ...input, operation: "changes" })
            .pipe(Effect.orElseSucceed(() => undefined)),
        ],
        { concurrency: 2 },
      );
      const taskIds = captureCandidates(status, task);
      const changedIds = changes ? captureCandidates(status, changes) : [];
      const ids = [
        ...new Set([...taskIds.slice(0, 6), ...changedIds.slice(0, 4), ...taskIds]),
      ].slice(0, 12);
      return Option.getOrUndefined(
        decode({
          projectId: source.projectId,
          workspaceFingerprint: status.scope.workspaceFingerprint,
          revision: status.revision,
          ids,
        }),
      );
    },
    (effect) =>
      effect.pipe(
        Effect.timeoutOption(PROJECT_INDEX_AUTOMATIC_QUERY_TIMEOUT_MS),
        Effect.map(Option.getOrUndefined),
        Effect.catchCause((cause) =>
          Cause.hasInterruptsOnly(cause) ? Effect.interrupt : Effect.undefined,
        ),
      ),
  );

/** Match the actual pending delivery. Applied metadata otherwise survives every subsequent turn. */
export function deliveredProjectReferences(
  checkpoint: OrchestrationV2ContextCompactionCheckpoint | undefined,
  handoffs: readonly OrchestrationV2ContextHandoff[],
) {
  if (!checkpoint?.projectReferences) return undefined;
  const id = `context-summary:${checkpoint.prefixFingerprint}`;
  return handoffs.some((handoff) =>
    handoff.history?.messages.some((message) => message.itemId === id),
  )
    ? checkpoint.projectReferences
    : undefined;
}

export function projectReferenceIds(
  status: ProjectIndexStatusV1 | undefined,
  references: OrchestrationV2CompactionReferences | undefined,
) {
  if (
    !status ||
    !references ||
    status.settings.autoContext === false ||
    status.settings.compactionReferences === false ||
    references.projectId !== status.scope.projectId ||
    references.workspaceFingerprint !== status.scope.workspaceFingerprint
  )
    return undefined;
  return references.ids;
}
