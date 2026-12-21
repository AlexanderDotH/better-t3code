import { forkBoundaryKey } from "@t3tools/client-runtime/thread-fork";
import type { ThreadForkBoundary } from "@t3tools/contracts";
import { Pressable } from "react-native";
import * as Dialog from "../../components/ui/Dialog";
import { Menu } from "../../components/ui/Menu";
import { SymbolView } from "../../components/ui/AppSymbol";
import { tryCopyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import type { ThreadFeedMessage } from "../../lib/threadActivity";
import { useMobileInterfaceTranslator } from "../../localization/useMobileInterfaceTranslator";
import { useThreadMessageReply, type ThreadReplyTarget } from "./MessageReplyAction";
import { timelineMessageMenuActions } from "./timeline-message-menu-actions";
import type { TimelineMessageActions } from "./use-timeline-message-actions";
import type { ThreadForkAction } from "./use-thread-fork-action";

type TimelineMessageMenuProps = {
  readonly message: ThreadFeedMessage;
  readonly actions: TimelineMessageActions;
  /** Offers Reply with the same eligibility as the reply button. */
  readonly reply?: ThreadReplyTarget;
  readonly copyText?: string;
  readonly fork?: { readonly action: ThreadForkAction; readonly boundary: ThreadForkBoundary };
};

export function TimelineMessageMenu(props: TimelineMessageMenuProps) {
  return props.reply ? (
    <ReplyableMessageMenu {...props} reply={props.reply} />
  ) : (
    <MessageMenu {...props} onReply={undefined} />
  );
}

function ReplyableMessageMenu(
  props: TimelineMessageMenuProps & { readonly reply: ThreadReplyTarget },
) {
  const reply = useThreadMessageReply(props.reply);
  return <MessageMenu {...props} onReply={reply.enabled ? reply.select : undefined} />;
}

function MessageMenu(
  props: TimelineMessageMenuProps & { readonly onReply: (() => void) | undefined },
) {
  const translator = useMobileInterfaceTranslator();
  const copyText = props.copyText;
  const fork = props.fork;
  const forkBusy =
    fork !== undefined && fork.action.pendingBoundaryKey === forkBoundaryKey(fork.boundary);
  const presentation = {
    reply: { title: translator.message("chat.reply.action"), image: "arrow.uturn.backward" },
    copy: { title: translator.message("mobile.thread.copyMessage"), image: "doc.on.doc" },
    fork: { title: translator.message("mobile.thread.forkHere"), image: "arrow.triangle.branch" },
    edit: { title: translator.message("mobile.timeline.editMessage"), image: "pencil" },
    rewind: {
      title: translator.message("mobile.timeline.editFromHere"),
      image: "clock.arrow.circlepath",
    },
  } as const;
  const actions = timelineMessageMenuActions({
    canReply: props.onReply !== undefined,
    copyText,
    fork: fork ? { disabled: fork.action.disabled || forkBusy } : null,
    canEdit: props.actions.canEdit(props.message),
    canRewind: props.actions.rewindTarget(props.message) !== null,
    historyEditable: props.actions.available,
  }).map(({ id, disabled }) => ({ id, ...presentation[id], attributes: { disabled } }));
  if (!actions.length) return null;
  const copy = async (text: string) => {
    if (await tryCopyTextWithHaptic(text)) return;
    Dialog.alert(
      translator.message("mobile.ui.couldNotCopy"),
      translator.message("settings.panels.tryAgain"),
    );
  };
  return (
    <Menu
      actions={actions}
      onPressAction={({ nativeEvent }) => {
        switch (nativeEvent.event) {
          case "reply":
            props.onReply?.();
            return;
          case "copy":
            if (copyText) void copy(copyText);
            return;
          case "fork":
            if (fork) fork.action.onFork(fork.boundary);
            return;
          case "edit":
            props.actions.onEdit(props.message);
            return;
          case "rewind":
            props.actions.onRewind(props.message);
        }
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={translator.message("mobile.timeline.messageActions")}
        className="android:size-12 ios:size-11 items-center justify-center active:opacity-50"
      >
        <SymbolView name="ellipsis" size={16} tintColorClassName="accent-foreground" />
      </Pressable>
    </Menu>
  );
}
