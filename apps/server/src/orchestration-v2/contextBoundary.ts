import type {
  OrchestrationV2Run,
  OrchestrationV2ThreadProjection,
  ScheduledTaskId,
} from "@t3tools/contracts";

import { cancelledBeforeStart } from "./RestartBackgroundNote.ts";

/** A fresh-session schedule run starts a side conversation; the thread's own one continues past it. */
export function isScheduledFreshRun(
  run: Pick<OrchestrationV2Run, "id" | "freshContext" | "userMessageId">,
  turnItems: OrchestrationV2ThreadProjection["turnItems"],
): boolean {
  return run.freshContext === true && scheduledRunTaskId(run, turnItems) !== undefined;
}

/** The schedule that sent the run's prompt, when one did. */
export function scheduledRunTaskId(
  run: Pick<OrchestrationV2Run, "id" | "userMessageId">,
  turnItems: OrchestrationV2ThreadProjection["turnItems"],
): ScheduledTaskId | undefined {
  // A steering restart replaces userMessageId; the run's first prompt still records its origin.
  // A command read loads these prompts for every fresh-context run and the thread's first run.
  let prompt: OrchestrationV2ThreadProjection["turnItems"][number] | undefined;
  for (const item of turnItems) {
    if (item.type !== "user_message") continue;
    if (item.runId === run.id) {
      if (prompt?.runId !== run.id || item.ordinal < prompt.ordinal) prompt = item;
    } else if (prompt === undefined && item.messageId === run.userMessageId) {
      prompt = item;
    }
  }
  return prompt?.type === "user_message" ? prompt.scheduledTaskId : undefined;
}

/** Ordinal of the latest started fresh-context run. Runs before it never reach a provider again. */
export function contextBoundaryOrdinal(
  projection: Pick<OrchestrationV2ThreadProjection, "runs" | "turnItems">,
): number {
  let boundary = 0;
  for (const run of projection.runs) {
    if (
      run.freshContext === true &&
      run.status !== "queued" &&
      !cancelledBeforeStart(run) &&
      run.ordinal > boundary &&
      !isScheduledFreshRun(run, projection.turnItems)
    ) {
      boundary = run.ordinal;
    }
  }
  return boundary;
}

function rowsSinceContextBoundary<T extends { readonly runId: OrchestrationV2Run["id"] | null }>(
  projection: Pick<OrchestrationV2ThreadProjection, "runs" | "turnItems">,
  rows: ReadonlyArray<T>,
) {
  const boundary = contextBoundaryOrdinal(projection);
  if (boundary === 0) return { boundary, rows };
  const kept = new Set(
    projection.runs.filter((run) => run.ordinal >= boundary).map((run) => run.id),
  );
  return { boundary, rows: rows.filter((row) => row.runId !== null && kept.has(row.runId)) };
}

export function messagesSinceContextBoundary(
  projection: Pick<OrchestrationV2ThreadProjection, "runs" | "turnItems" | "messages">,
) {
  return rowsSinceContextBoundary(projection, projection.messages).rows;
}

/** Rows of runs from the latest context boundary on; all rows when nothing was cleared. */
export function turnItemsSinceContextBoundary(
  projection: Pick<OrchestrationV2ThreadProjection, "runs" | "turnItems">,
): { readonly boundary: number; readonly turnItems: OrchestrationV2ThreadProjection["turnItems"] } {
  const { boundary, rows } = rowsSinceContextBoundary(projection, projection.turnItems);
  return { boundary, turnItems: rows };
}
