import { useAtomValue } from "@effect/atom-react";
import { msg } from "gt-react-native";
import { AsyncResult, Atom } from "effect/reactivity";
import type { ProjectChatSettings, ScopedProjectRef } from "@t3tools/contracts";
import type { ResolvedProjectChatSettings } from "@t3tools/client-runtime/project-chat-settings";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";

import { m } from "../betterT3/messages";
import { appAtomRegistry } from "./atom-registry";
import { serverEnvironment } from "./server";
import { setPendingConnectionError } from "./use-remote-environment-registry";

const EMPTY_PROJECT_CHAT_SETTINGS_ATOM = Atom.make<ProjectChatSettings | undefined>(undefined);

export function useRememberedProjectChatSettings(target: ScopedProjectRef | null) {
  return useAtomValue(
    target === null
      ? EMPTY_PROJECT_CHAT_SETTINGS_ATOM
      : serverEnvironment.projectChatSettingsValueAtom(target),
  );
}

export function rememberMobileProjectChatSettings(
  target: ScopedProjectRef,
  settings: ResolvedProjectChatSettings,
): void {
  void runAtomCommand(
    appAtomRegistry,
    serverEnvironment.rememberProjectChatSettings,
    { ...target, settings },
    { reportFailure: false, reportDefect: false },
  ).then((result) => {
    if (!AsyncResult.isFailure(result) || isAtomCommandInterrupted(result)) return;
    setPendingConnectionError(
      errorDisplayMessage(squashAtomCommandFailure(result), m) ??
        m(msg("Could not remember project chat settings.")),
    );
  });
}
