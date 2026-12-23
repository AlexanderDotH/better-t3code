import * as Schema from "effect/Schema";

import { IsoDateTime, MessageId, NonNegativeInt, SubagentId, ThreadId } from "../baseSchemas.ts";
import { OrchestrationV2ProjectedTurnItem, OrchestrationV2TurnItem } from "../orchestrationV2.ts";

type TurnItem = (typeof OrchestrationV2TurnItem.members)[number];

const turnItemOf = <const Type extends "user_message" | "assistant_message">(type: Type) =>
  OrchestrationV2TurnItem.members.find((member) => member.fields.type.literal === type) as Extract<
    TurnItem,
    { readonly fields: { readonly type: Schema.Literal<Type> } }
  >;

export const InlineReplyRow = Schema.Struct({
  threadId: ThreadId,
  replyTopicId: SubagentId,
  createdAt: IsoDateTime,
  row: OrchestrationV2ProjectedTurnItem.mapFields((fields) => ({
    ...fields,
    item: Schema.Union([turnItemOf("user_message"), turnItemOf("assistant_message")]),
  })),
});
export type InlineReplyRow = typeof InlineReplyRow.Type;

export const InlineReplyPage = Schema.Struct({
  rows: Schema.Array(InlineReplyRow),
  nextCursor: Schema.NullOr(Schema.String),
  snapshotSequence: NonNegativeInt,
});
export type InlineReplyPage = typeof InlineReplyPage.Type;

export const InlineReplyStreamItem = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("snapshot"), page: InlineReplyPage }),
  Schema.Struct({
    kind: Schema.Literal("upsert"),
    sequence: NonNegativeInt,
    rows: Schema.Array(InlineReplyRow),
  }),
  Schema.Struct({
    kind: Schema.Literal("remove"),
    sequence: NonNegativeInt,
    threadId: ThreadId,
    messageIds: Schema.Array(MessageId),
  }),
]);
export type InlineReplyStreamItem = typeof InlineReplyStreamItem.Type;
