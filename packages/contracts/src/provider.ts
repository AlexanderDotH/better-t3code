import * as Schema from "effect/Schema";
import {
  IsoDateTime,
  ProviderThreadId,
  ThreadId,
  TrimmedNonEmptyString,
  ApprovalRequestId,
  EventId,
  ProviderItemId,
  RuntimeSessionId,
  SubagentId,
  TurnId,
} from "./baseSchemas.ts";

import {
  ProviderApprovalPolicy,
  ProviderInteractionMode,
  ProviderRequestKind,
  ProviderSandboxMode,
  RuntimeMode,
} from "./providerPolicy.ts";
import { ProviderInstanceId, ProviderDriverKind } from "./providerInstance.ts";
import {
  ChatAttachment,
  getProviderAttachmentLimitError,
  PROVIDER_SEND_TURN_MAX_INPUT_CHARS,
} from "./chatAttachment.ts";
import { ModelSelection } from "./modelSelection.ts";

import { SignInUrl } from "./providerSetup.ts";
import { ProjectMemoryMode } from "./projectMemory.ts";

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

export const ProviderSendTurnInput = Schema.Struct({
  threadId: ThreadId,
  /** Internal recovery: permits empty turns only for adapters supporting promptless continuation. */
  continuation: Schema.optional(Schema.Boolean),
  input: Schema.optional(
    TrimmedNonEmptyString.check(Schema.isMaxLength(PROVIDER_SEND_TURN_MAX_INPUT_CHARS)),
  ),
  attachments: Schema.optional(
    Schema.Array(ChatAttachment).check(
      Schema.makeFilter((attachments) => getProviderAttachmentLimitError(attachments) ?? true),
    ),
  ),
  // Server-owned continuation context is validated separately from the new
  // user turn. It must never be trimmed to the composer transport limits.
  transcriptHandoff: Schema.optional(ProviderTurnTranscriptHandoff),
  modelSelection: Schema.optional(ModelSelection),
  interactionMode: Schema.optional(ProviderInteractionMode),
});
export type ProviderSendTurnInput = typeof ProviderSendTurnInput.Type;

export const ProviderUploadFeedbackInput = Schema.Struct({
  threadId: ThreadId,
  reason: Schema.optional(TrimmedNonEmptyString),
});
export type ProviderUploadFeedbackInput = typeof ProviderUploadFeedbackInput.Type;

export const ProviderUploadFeedbackResult = Schema.Struct({
  feedbackId: TrimmedNonEmptyString,
});
export type ProviderUploadFeedbackResult = typeof ProviderUploadFeedbackResult.Type;

const McpServerName = TrimmedNonEmptyString.check(Schema.isMaxLength(256));

/** One of an agent's MCP servers, in the thread whose session asked for a sign-in. */
export const ProviderMcpSignInStartInput = Schema.Struct({
  threadId: ThreadId,
  providerThreadId: ProviderThreadId,
  server: McpServerName,
});
export type ProviderMcpSignInStartInput = typeof ProviderMcpSignInStartInput.Type;

export const ProviderMcpSignInStartResult = Schema.Struct({
  /** The page to approve the sign-in on; null when the server needs none any more. */
  authorizationUrl: Schema.NullOr(SignInUrl),
  /** The environment's time when it found the server already signed in. */
  signedInAt: Schema.NullOr(IsoDateTime),
});
export type ProviderMcpSignInStartResult = typeof ProviderMcpSignInStartResult.Type;

export const ProviderMcpSignInCompleteInput = Schema.Struct({
  ...ProviderMcpSignInStartInput.fields,
  /** The address the browser was sent to after approving, usually a localhost page. */
  callbackUrl: TrimmedNonEmptyString.check(Schema.isMaxLength(16_384)),
});
export type ProviderMcpSignInCompleteInput = typeof ProviderMcpSignInCompleteInput.Type;

export const ProviderMcpSignInCompleteResult = Schema.Struct({
  /** The environment's time, so a later notice that needs a sign-in again offers one. */
  signedInAt: IsoDateTime,
});
export type ProviderMcpSignInCompleteResult = typeof ProviderMcpSignInCompleteResult.Type;

/** Safe to show: never carries the callback URL, codes or tokens. */
export class ProviderMcpSignInError extends Schema.TaggedError<ProviderMcpSignInError>()(
  "ProviderMcpSignInError",
  {
    server: Schema.String,
    detail: Schema.String,
  },
) {
  override get message(): string {
    return this.detail;
  }
}

// ── Labs MCP gateway: sign-ins T3 holds for the environment's servers ──

/**
 * Why the gateway can't serve a server. `turned-off`: switched off in settings, which still
 * lists it so a sign-in it holds can be signed out; `labs-off`: the MCP gateway Labs setting is off;
 * `runs-locally`: a command server, which agents start themselves; `insecure-address`: plain
 * HTTP to another machine, where T3 won't send a credential.
 */
export const McpGatewayUnavailableReason = Schema.Literals([
  "turned-off",
  "labs-off",
  "runs-locally",
  "insecure-address",
]);
export type McpGatewayUnavailableReason = typeof McpGatewayUnavailableReason.Type;

/** One configured server as the gateway sees it. Never carries a secret, token or header. */
export const McpGatewayServer = Schema.Struct({
  name: McpServerName,
  /** Its URL or command line, never a secret. */
  summary: Schema.String,
  /** Absent when agents reach it through the gateway once T3 signs it in. */
  unavailable: Schema.optionalKey(McpGatewayUnavailableReason),
  /** Its icon as a small data URL: the one it advertises, else its site's favicon. */
  icon: Schema.optionalKey(Schema.String),
  /**
   * T3's own sign-in: `no-sign-in` when the server answers but offers no OAuth sign-in (or runs as
   * a command), `unreachable` when nothing answered to tell.
   */
  signIn: Schema.Literals(["signed-in", "signed-out", "no-sign-in", "unreachable"]),
});
export type McpGatewayServer = typeof McpGatewayServer.Type;

export const McpGatewayServers = Schema.Struct({
  /** The MCP gateway Labs setting. */
  enabled: Schema.Boolean,
  servers: Schema.Array(McpGatewayServer),
});
export type McpGatewayServers = typeof McpGatewayServers.Type;

/** Each configured server's icon by name, for its tools in a transcript. */
export const McpServerIcons = Schema.Struct({
  icons: Schema.Record(McpServerName, Schema.String),
});
export type McpServerIcons = typeof McpServerIcons.Type;

export const McpGatewayServerInput = Schema.Struct({ server: McpServerName });
export type McpGatewayServerInput = typeof McpGatewayServerInput.Type;

export const McpGatewaySignInStartResult = Schema.Struct({ authorizationUrl: SignInUrl });
export type McpGatewaySignInStartResult = typeof McpGatewaySignInStartResult.Type;

export const McpGatewaySignInCompleteInput = Schema.Struct({
  server: McpServerName,
  /** The address the browser was sent to after approving, usually a localhost page. */
  callbackUrl: TrimmedNonEmptyString.check(Schema.isMaxLength(16_384)),
});
export type McpGatewaySignInCompleteInput = typeof McpGatewaySignInCompleteInput.Type;

export class ProviderUploadFeedbackError extends Schema.TaggedError<ProviderUploadFeedbackError>()(
  "ProviderUploadFeedbackError",
  {
    threadId: ThreadId,
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return `Failed to upload feedback for thread ${this.threadId}.`;
  }
}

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
