import {
  DEEP_PLAN_VERSION_QUERY_PARAM,
  DEEP_PLAN_VERSION_TEXT,
  type OrchestrationV2AppThread,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2ShellStreamItem,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2ThreadShell,
  type OrchestrationV2ThreadStreamItem,
} from "@t3tools/contracts";

// Older clients use closed schemas for both fields and otherwise reject the whole thread.
function withoutDeepPlan<T extends OrchestrationV2AppThread | OrchestrationV2ThreadShell>(
  thread: T,
): T {
  if (thread.deepPlan == null && thread.deepPlanExecution === undefined) return thread;
  return { ...thread, deepPlan: null, deepPlanExecution: undefined };
}

interface ShellRows {
  readonly threads?: ReadonlyArray<OrchestrationV2ThreadShell>;
  readonly archivedThreads?: ReadonlyArray<OrchestrationV2ThreadShell>;
}

export function withoutDeepPlanFromShellRows<T extends ShellRows>(value: T): T {
  return {
    ...value,
    ...(value.threads === undefined ? {} : { threads: value.threads.map(withoutDeepPlan) }),
    ...(value.archivedThreads === undefined
      ? {}
      : { archivedThreads: value.archivedThreads.map(withoutDeepPlan) }),
  };
}

export function withoutDeepPlanFromProjection(projection: OrchestrationV2ThreadProjection) {
  return { ...projection, thread: withoutDeepPlan(projection.thread) };
}

interface SnapshotQuery {
  readonly [DEEP_PLAN_VERSION_QUERY_PARAM]?: string | undefined;
}

const readsDeepPlan = (query: SnapshotQuery) =>
  query[DEEP_PLAN_VERSION_QUERY_PARAM] === DEEP_PLAN_VERSION_TEXT;

/** A thread as the client behind an HTTP request can read it. */
export const betterT3WireProjection = (
  query: SnapshotQuery,
  projection: OrchestrationV2ThreadProjection,
) => (readsDeepPlan(query) ? projection : withoutDeepPlanFromProjection(projection));

const hasShellRows = <T extends object>(answer: T): answer is T & ShellRows => "threads" in answer;

/** The shell answer as the client behind an HTTP request can read it. */
export const betterT3WireShell = <T extends object>(query: SnapshotQuery, answer: T): T =>
  readsDeepPlan(query) || !hasShellRows(answer) ? answer : withoutDeepPlanFromShellRows(answer);

export function withoutDeepPlanFromShellStream(
  item: OrchestrationV2ShellStreamItem,
): OrchestrationV2ShellStreamItem {
  if (item.kind === "snapshot")
    return { ...item, snapshot: withoutDeepPlanFromShellRows(item.snapshot) };
  if (item.kind === "thread.updated") return { ...item, thread: withoutDeepPlan(item.thread) };
  if (
    item.kind === "thread.patched" &&
    ("deepPlan" in item.patch || "deepPlanExecution" in item.patch)
  ) {
    const { deepPlan: _plan, deepPlanExecution: _execution, ...patch } = item.patch;
    return Object.keys(patch).length === 0
      ? { kind: "cursor", sequence: item.sequence }
      : { ...item, patch };
  }
  return item;
}

function hasDeepPlanThreadPayload(
  event: Extract<OrchestrationV2ThreadStreamItem, { kind: "event" }>["event"],
): event is Extract<OrchestrationV2DomainEvent, { payload: OrchestrationV2AppThread }> {
  return (
    typeof event.payload === "object" &&
    event.payload !== null &&
    ("deepPlan" in event.payload || "deepPlanExecution" in event.payload)
  );
}

export function withoutDeepPlanFromThreadStream(
  item: OrchestrationV2ThreadStreamItem,
): OrchestrationV2ThreadStreamItem {
  if (item.kind === "snapshot")
    return { ...item, projection: withoutDeepPlanFromProjection(item.projection) };
  if (item.kind !== "event") return item;
  const { event } = item;
  if (hasDeepPlanThreadPayload(event)) {
    return { ...item, event: { ...event, payload: withoutDeepPlan(event.payload) } };
  }
  return item;
}
