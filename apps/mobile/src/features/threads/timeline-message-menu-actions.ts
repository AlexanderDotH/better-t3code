export type TimelineMessageMenuActionId = "reply" | "copy" | "fork" | "edit" | "rewind";

/** The message menu lists what the message allows; only actions that rewrite history wait for an idle thread. */
export function timelineMessageMenuActions(input: {
  readonly canReply: boolean;
  readonly copyText: string | undefined;
  readonly fork: { readonly disabled: boolean } | null;
  readonly canEdit: boolean;
  readonly canRewind: boolean;
  readonly historyEditable: boolean;
}): ReadonlyArray<{ readonly id: TimelineMessageMenuActionId; readonly disabled: boolean }> {
  return [
    ...(input.canReply ? [{ id: "reply" as const, disabled: false }] : []),
    ...(input.copyText?.trim() ? [{ id: "copy" as const, disabled: false }] : []),
    ...(input.fork ? [{ id: "fork" as const, disabled: input.fork.disabled }] : []),
    ...(input.canEdit ? [{ id: "edit" as const, disabled: !input.historyEditable }] : []),
    ...(input.canRewind ? [{ id: "rewind" as const, disabled: !input.historyEditable }] : []),
  ];
}
