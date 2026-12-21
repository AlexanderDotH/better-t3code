import { useAtomValue } from "@effect/atom-react";
import {
  resolveBetterT3FeatureFlag,
  type EnvironmentId,
  type ResolvedKeybindingsConfig,
  type SpeechTranscriptionOptions,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useEffect, useLayoutEffect, useRef } from "react";

import { isCommandPaletteOpen } from "../commandPaletteBus";
import { toastManager } from "../components/ui/toast";
import { useClientSettings } from "../hooks/useSettings";
import { useStableCallback } from "../hooks/useStableCallback";
import { resolveShortcutCommand, shortcutLabelForCommand } from "../keybindings";
import { getTerminalFocusOwner } from "../lib/terminalFocus";
import { serverEnvironment } from "../state/server";
import { useAtomCommand } from "../state/use-atom-command";
import { bindAudioGrant } from "./voiceConsent";
import { hasAnyActiveVoiceInput } from "./voiceInputSession";
import {
  attachVoiceModeTarget,
  detachVoiceModeTarget,
  failVoiceMode,
  getVoiceModeSnapshot,
  registerVoiceModeToggle,
  startVoiceMode,
  stopVoiceMode,
  useVoiceModeSnapshot,
  type VoiceModeTarget,
} from "./voiceModeSession";
import {
  createVoiceModeTranscriber,
  voiceModeRouteKey,
  type VoiceModeRoute,
} from "./voiceModeTranscribers";

type VoiceModeInput = {
  /** The chat's `scopedThreadKey`; a draft keeps its key when it becomes its thread. */
  readonly ownerKey: string | null;
  /** False for composers kept mounted out of sight; only the chat on screen listens. */
  readonly presented: boolean;
  readonly environmentId: EnvironmentId;
  readonly route: VoiceModeRoute;
  readonly readOptions: () => SpeechTranscriptionOptions;
  /** Why this chat cannot take voice messages right now, or null. */
  readonly blockedReason: string | null;
  /** A new chat whose first message creates its thread. */
  readonly startsThread: boolean;
  readonly keybindings: ResolvedKeybindingsConfig;
  readonly terminalOpen: boolean;
  readonly modelPickerOpen: boolean;
  readonly isRunning: () => boolean;
  readonly interrupt: () => void;
  readonly send: VoiceModeTarget["send"];
  readonly restoreDraft: VoiceModeTarget["restoreDraft"];
};

const inDialog = (target: EventTarget | null) =>
  target instanceof Element && target.closest('[role="dialog"],[role="menu"],[role="listbox"]');

export function useVoiceMode(input: VoiceModeInput) {
  const gt = useGT();
  const flagOn = useClientSettings((settings) =>
    resolveBetterT3FeatureFlag(settings.betterT3Device, "voice.liveMode"),
  );
  const pauseMs = useClientSettings((settings) => settings.voiceModePauseMs);
  const config = useAtomValue(serverEnvironment.configValueAtom(input.environmentId));
  const refreshRanking = useAtomCommand(serverEnvironment.getVoiceModelRanking, {
    reportFailure: false,
  });
  const snapshot = useVoiceModeSnapshot();
  const visible = flagOn && config?.environment.capabilities.supportsVoiceMode === true;
  const active =
    input.ownerKey !== null && snapshot.ownerKey === input.ownerKey && snapshot.phase !== "off";
  const secure = typeof window === "undefined" || window.isSecureContext;
  const disabledReason =
    input.blockedReason ??
    (!secure
      ? gt`Voice mode needs HTTPS or localhost. Use the desktop app for plain-HTTP servers.`
      : input.route.kind === "unavailable"
        ? input.route.reason
        : null);
  const routeKey = voiceModeRouteKey(input.route);

  const latest = { input, pauseMs, disabledReason, visible, routeKey };
  const latestRef = useRef(latest);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes committed props to the session, which calls back after awaits
  useLayoutEffect(() => {
    latestRef.current = latest;
  });

  const createTarget = useStableCallback(
    (key: string, pause: number, startsThread: boolean): VoiceModeTarget | null => {
      const current = latestRef.current;
      const { route, ownerKey } = current.input;
      if (!ownerKey || route.kind === "unavailable") return null;
      // AssemblyAI is bound to its environment rather than a stored grant, as in dictation.
      const hasAudioConsent =
        route.kind === "assembly-ai" ? () => true : bindAudioGrant(route.grantId);
      return {
        ownerKey,
        routeKey: key,
        transcriber: createVoiceModeTranscriber(route, {
          hasAudioConsent,
          readOptions: () => latestRef.current.input.readOptions(),
        }),
        hasAudioConsent,
        pauseMs: pause,
        startsThread,
        isRunning: () => latestRef.current.input.isRunning(),
        interrupt: () => latestRef.current.input.interrupt(),
        send: (sentence, messageId) => {
          const latest = latestRef.current;
          if (
            typeof sentence !== "string" &&
            (key !== latest.routeKey || latest.input.ownerKey !== ownerKey || !hasAudioConsent())
          )
            return Promise.resolve(false);
          return latest.input.send(sentence, messageId);
        },
        restoreDraft: current.input.restoreDraft,
      };
    },
  );

  const toggle = useStableCallback(() => {
    const { input: current, disabledReason: reason, visible: shown } = latestRef.current;
    const session = getVoiceModeSnapshot();
    if (session.phase !== "off" && session.ownerKey === current.ownerKey) {
      stopVoiceMode();
      return;
    }
    if (!shown) return;
    if (reason !== null) {
      toastManager.add({ type: "info", title: reason });
      return;
    }
    if (hasAnyActiveVoiceInput()) {
      toastManager.add({ type: "info", title: gt`Finish the dictation first.` });
      return;
    }
    const next = createTarget(
      latestRef.current.routeKey,
      latestRef.current.pauseMs,
      current.startsThread,
    );
    if (!next) return;
    // One microphone: starting here ends voice mode in another chat.
    if (session.phase !== "off") stopVoiceMode();
    if (startVoiceMode(next))
      void refreshRanking({ environmentId: current.environmentId, input: { refresh: true } });
  });

  const { ownerKey, presented, startsThread } = input;
  const unavailableReason = input.route.kind === "unavailable" ? input.route.reason : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- lends the session this chat's composer while it is on screen, and pauses it when the chat leaves
  useEffect(() => {
    if (!ownerKey || !presented) return;
    if (unavailableReason !== null) failVoiceMode(ownerKey, unavailableReason);
    else {
      // Re-lent when a new chat becomes its thread, which releases the next sentence.
      const next = createTarget(routeKey, pauseMs, startsThread);
      if (next) attachVoiceModeTarget(next);
    }
    const unregister = registerVoiceModeToggle(toggle);
    return () => {
      unregister();
      detachVoiceModeTarget(ownerKey);
    };
  }, [
    ownerKey,
    presented,
    routeKey,
    unavailableReason,
    pauseMs,
    startsThread,
    createTarget,
    toggle,
  ]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- owns the window listeners for the voice mode chord and for Escape
  useEffect(() => {
    if (!presented || !visible) return;
    const onShortcut = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || isCommandPaletteOpen()) return;
      if (event.target instanceof Element && event.target.closest("[data-keybinding-capture]"))
        return;
      const { keybindings, terminalOpen, modelPickerOpen } = latestRef.current.input;
      const command = resolveShortcutCommand(event, keybindings, {
        matchCommand: (candidate) => candidate === "composer.voiceMode",
        readContext: () => ({
          terminalFocus: getTerminalFocusOwner() !== null,
          terminalOpen,
          modelPickerOpen,
        }),
      });
      if (command !== "composer.voiceMode") return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) toggle();
    };
    // Bubbling, so menus and dialogs that handle Escape first keep it.
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      const session = getVoiceModeSnapshot();
      if (session.phase === "off" || session.ownerKey !== latestRef.current.input.ownerKey) return;
      if (inDialog(event.target)) return;
      event.preventDefault();
      stopVoiceMode();
    };
    window.addEventListener("keydown", onShortcut, true);
    window.addEventListener("keydown", onEscape);
    return () => {
      window.removeEventListener("keydown", onShortcut, true);
      window.removeEventListener("keydown", onEscape);
    };
  }, [presented, visible, toggle]);

  return {
    visible,
    active,
    disabledReason: active ? null : disabledReason,
    shortcutLabel: shortcutLabelForCommand(input.keybindings, "composer.voiceMode", {
      context: { terminalFocus: false, terminalOpen: input.terminalOpen },
    }),
    toggle,
  };
}
