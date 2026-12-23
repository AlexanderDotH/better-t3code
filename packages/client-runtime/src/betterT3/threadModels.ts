import type {
  DeepPlanExecutionContext,
  ModelSelection,
  OrchestrationHarnessSyncState,
  OrchestrationV2AutoReasoningDiagnostic,
  OrchestrationV2MessageReply,
  OrchestrationV2ThreadShell,
  StoredDeepPlanRun,
} from "@t3tools/contracts";
import type { EnvironmentThreadShell } from "../state/models.ts";

export interface BetterT3ThreadRunFields {
  readonly resolvedModelSelection?: ModelSelection;
  readonly autoReasoning?: OrchestrationV2AutoReasoningDiagnostic;
}

export interface BetterT3ThreadShellFields {
  readonly deepPlan?: StoredDeepPlanRun | null;
  readonly deepPlanExecution?: DeepPlanExecutionContext;
  readonly harnessSync?: OrchestrationHarnessSyncState | null;
  readonly messageReply?: OrchestrationV2MessageReply;
  readonly editedAppId?: OrchestrationV2ThreadShell["editedAppId"];
}

export function betterT3ThreadShellFields(
  thread: OrchestrationV2ThreadShell,
): BetterT3ThreadShellFields {
  return {
    ...(thread.editedAppId === undefined ? {} : { editedAppId: thread.editedAppId }),
    ...(thread.deepPlan === undefined ? {} : { deepPlan: thread.deepPlan }),
    ...(thread.deepPlanExecution === undefined
      ? {}
      : { deepPlanExecution: thread.deepPlanExecution }),
    ...(thread.harnessSync === undefined ? {} : { harnessSync: thread.harnessSync }),
    ...(thread.messageReply === undefined ? {} : { messageReply: thread.messageReply }),
  };
}

export type ThreadListStatus =
  | "approval"
  | "input"
  | "request"
  | "working"
  | "waiting"
  | "failed"
  | "limited"
  | "ready";

type ThreadStatusInput = Pick<
  EnvironmentThreadShell,
  | "hasPendingApprovals"
  | "hasPendingUserInput"
  | "pendingSubagentRequest"
  | "pendingGuestMessageCount"
  | "runtime"
> & { readonly blockedOnThreadWait?: boolean | undefined };

export function resolveThreadStatus(thread: ThreadStatusInput): ThreadListStatus {
  if (thread.hasPendingApprovals || thread.pendingSubagentRequest === "approval") {
    return "approval";
  }
  if (thread.hasPendingUserInput || thread.pendingSubagentRequest === "user_input") {
    return "input";
  }
  if ((thread.pendingGuestMessageCount ?? 0) > 0) {
    return "request";
  }
  if (thread.runtime?.status === "running" && thread.blockedOnThreadWait === true) {
    return "waiting";
  }
  if (
    thread.runtime !== null &&
    ["preparing", "queued", "starting", "running", "waiting"].includes(thread.runtime.status)
  ) {
    return "working";
  }
  if (thread.runtime?.status === "idle") {
    return "waiting";
  }
  if (thread.runtime?.status === "failed") {
    return thread.runtime.lastErrorClass === "usage_limit" ? "limited" : "failed";
  }
  return "ready";
}
