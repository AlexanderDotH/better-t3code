import * as Schema from "effect/Schema";
import {
  ApprovalRequestId,
  EventId,
  IsoDateTime,
  ProviderItemId,
  RuntimeSessionId,
  SubagentId,
  ThreadId,
  TrimmedNonEmptyString,
  TurnId,
} from "../baseSchemas.ts";
import { ChatAttachment } from "../chatAttachment.ts";
import { ModelSelection } from "../modelSelection.ts";
import { ProjectMemoryMode } from "../projectMemory.ts";
import { ProviderDriverKind, ProviderInstanceId } from "../providerInstance.ts";
import {
  ProviderApprovalPolicy,
  ProviderRequestKind,
  ProviderSandboxMode,
  RuntimeMode,
} from "../providerPolicy.ts";

const ProviderSessionStatus = Schema.Literals([
  "connecting",
  "ready",
  "running",
  "error",
  "closed",
]);

export const ProviderSessionPurpose = Schema.Literals([
  "interactive",
  "fetch-worker",
  "subagent-worker",
]);
export type ProviderSessionPurpose = typeof ProviderSessionPurpose.Type;

const DEFAULT_PROVIDER_SESSION_PURPOSE: ProviderSessionPurpose = "interactive";

export const resolveProviderSessionPurpose = (
  purpose: ProviderSessionPurpose | undefined,
): ProviderSessionPurpose => purpose ?? DEFAULT_PROVIDER_SESSION_PURPOSE;

export const ProviderSession = Schema.Struct({
  provider: ProviderDriverKind,
  // Optional during the driver/instance migration. Once every producer
  // populates it (post-slice-4), routing flips to instance-id-only and the
  // legacy `provider` field is removed.
  providerInstanceId: Schema.optional(ProviderInstanceId),
  status: ProviderSessionStatus,
  runtimeMode: RuntimeMode,
  cwd: Schema.optional(TrimmedNonEmptyString),
  model: Schema.optional(TrimmedNonEmptyString),
  threadId: ThreadId,
  // Historical sessions predate runtime lease fencing.
  runtimeSessionId: Schema.optional(RuntimeSessionId),
  resumeCursor: Schema.optional(Schema.Unknown),
  activeTurnId: Schema.optional(TurnId),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  lastError: Schema.optional(TrimmedNonEmptyString),
});
export type ProviderSession = typeof ProviderSession.Type;

export const ProviderSessionStartInput = Schema.Struct({
  threadId: ThreadId,
  purpose: Schema.optional(ProviderSessionPurpose),
  // Assigned by ProviderService before entering an adapter. Optional only for
  // persisted and legacy producers while runtime lease fencing rolls out.
  runtimeSessionId: Schema.optional(RuntimeSessionId),
  provider: Schema.optional(ProviderDriverKind),
  // See ProviderSession for the migration story.
  providerInstanceId: Schema.optional(ProviderInstanceId),
  cwd: Schema.optional(TrimmedNonEmptyString),
  title: Schema.optional(TrimmedNonEmptyString),
  modelSelection: Schema.optional(ModelSelection),
  resumeCursor: Schema.optional(Schema.Unknown),
  freshSession: Schema.optional(Schema.Boolean),
  projectMemoryMode: Schema.optional(ProjectMemoryMode),
  approvalPolicy: Schema.optional(ProviderApprovalPolicy),
  sandboxMode: Schema.optional(ProviderSandboxMode),
  runtimeMode: RuntimeMode,
});
export type ProviderSessionStartInput = typeof ProviderSessionStartInput.Type;

export const ProviderForkCursor = Schema.Struct({
  providerThreadId: TrimmedNonEmptyString,
  providerTurnId: TrimmedNonEmptyString,
});
export type ProviderForkCursor = typeof ProviderForkCursor.Type;

export const ProviderForkStrategy = Schema.Literals(["provider-native", "compact-handoff"]);
export type ProviderForkStrategy = typeof ProviderForkStrategy.Type;

export const ProviderCompactThreadInput = Schema.Struct({ threadId: ThreadId });
export type ProviderCompactThreadInput = typeof ProviderCompactThreadInput.Type;

export class ProviderCompactionError extends Schema.TaggedError<ProviderCompactionError>()(
  "ProviderCompactionError",
  {
    reason: Schema.Literals(["unavailable", "failed"]),
    detail: TrimmedNonEmptyString,
  },
) {}

export const ProviderTurnTranscriptHandoff = Schema.Struct({
  text: TrimmedNonEmptyString,
  attachments: Schema.optional(Schema.Array(ChatAttachment)),
});
export type ProviderTurnTranscriptHandoff = typeof ProviderTurnTranscriptHandoff.Type;

const ProviderEventKind = Schema.Literals(["session", "notification", "request", "error"]);

export const ProviderEvent = Schema.Struct({
  id: EventId,
  kind: ProviderEventKind,
  provider: ProviderDriverKind,
  // See ProviderSession for the migration story.
  providerInstanceId: Schema.optional(ProviderInstanceId),
  threadId: ThreadId,
  subagentId: Schema.optional(SubagentId),
  providerThreadId: Schema.optional(TrimmedNonEmptyString),
  createdAt: IsoDateTime,
  method: TrimmedNonEmptyString,
  message: Schema.optional(TrimmedNonEmptyString),
  turnId: Schema.optional(TurnId),
  itemId: Schema.optional(ProviderItemId),
  requestId: Schema.optional(ApprovalRequestId),
  requestKind: Schema.optional(ProviderRequestKind),
  textDelta: Schema.optional(Schema.String),
  payload: Schema.optional(Schema.Unknown),
});
export type ProviderEvent = typeof ProviderEvent.Type;
