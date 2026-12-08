import { useEffect } from "react";

import { useInterfaceTranslator } from "../hooks/useInterfaceTranslator";
import { useOpenComposerChat } from "../hooks/useOpenComposerChat";
import { stopComposerDictation, useComposerDictationStore } from "../lib/composerDictation";
import { readThreadShell } from "../state/entities";
import { toastManager } from "./ui/toast";
import { stackedThreadToast } from "./ui/toastHelpers";

/** Keeps an open microphone visible, and stoppable, while its chat is not on screen. */
export function BackgroundDictationToast() {
  const translate = useInterfaceTranslator().message;
  const openChat = useOpenComposerChat();
  const recordingKey = useComposerDictationStore(
    ({ views, attachedKeys }) =>
      Object.entries(views).find(
        ([key, view]) =>
          (view.state === "starting" || view.state === "recording") && !attachedKeys.has(key),
      )?.[0] ?? null,
  );
  const chat = useComposerDictationStore(({ views }) =>
    recordingKey === null ? null : (views[recordingKey]?.chat ?? null),
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- opens and closes an imperative toastManager toast with the background recording
  useEffect(() => {
    if (recordingKey === null || chat === null) return;
    const title = typeof chat === "string" ? null : readThreadShell(chat)?.title;
    const toastId = toastManager.add(
      stackedThreadToast({
        type: "info",
        title: translate("chat.composer.voiceStillRecording"),
        ...(title ? { description: title } : {}),
        timeout: 0,
        actionProps: {
          children: translate("common.open"),
          onClick: () => openChat(chat),
        },
        data: {
          hideCopyButton: true,
          secondaryActionProps: {
            children: translate("chat.composer.voiceStop"),
            onClick: () => void stopComposerDictation(recordingKey),
          },
        },
      }),
    );
    return () => toastManager.close(toastId);
  }, [chat, openChat, recordingKey, translate]);

  return null;
}
