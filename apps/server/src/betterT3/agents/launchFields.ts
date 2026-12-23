import type {
  AgentAppId,
  MessageReplyReference,
  OrchestrationV2Command,
  SubagentId,
} from "@t3tools/contracts";

type MessageDispatch = Extract<OrchestrationV2Command, { type: "message.dispatch" }>;

/** What this fork adds to the first message of a launched thread. */
export interface BetterT3InitialMessage {
  readonly allowAgentPlanMode?: boolean | undefined;
  readonly voiceMode?: boolean | undefined;
  readonly deepPlanning?: boolean | undefined;
  readonly replyTo?: MessageReplyReference | undefined;
  readonly replyTopicId?: SubagentId | undefined;
  readonly fetchMode?: "repository-exploration" | undefined;
  readonly idleGuard?: MessageDispatch["idleGuard"] | undefined;
}

export interface BetterT3LaunchInput {
  readonly editedAppId?: AgentAppId;
}

export const betterT3MessageFields = (message: BetterT3InitialMessage) => ({
  ...(message.allowAgentPlanMode === true ? { allowAgentPlanMode: true as const } : {}),
  ...(message.voiceMode === true ? { voiceMode: true as const } : {}),
  ...(message.deepPlanning === undefined ? {} : { deepPlanning: message.deepPlanning }),
  ...(message.replyTo === undefined ? {} : { replyTo: message.replyTo }),
  ...(message.replyTopicId === undefined ? {} : { replyTopicId: message.replyTopicId }),
  ...(message.fetchMode === undefined ? {} : { fetchMode: message.fetchMode }),
  ...(message.idleGuard === undefined ? {} : { idleGuard: message.idleGuard }),
});
