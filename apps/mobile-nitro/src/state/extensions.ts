import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { createExtensionsEnvironmentAtoms } from "@t3tools/client-runtime/state/extensions";
import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  AuthTerminalOperateScope,
  type EnvironmentId,
  type ExtensionsCommand,
  type ExtensionsResult,
  type ExtensionsSnapshot,
  type ThreadId,
} from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { msg } from "gt-i18n";

import { connectionAtomRuntime } from "../connection/runtime.ts";
import { m } from "../i18n/messages.ts";
import { useAppForeground, useIsFocused } from "../lib/screenState.ts";
import { appAtomRegistry } from "./registry.ts";
import { readEnvironmentScope, serverEnvironment, useEnvironmentScope } from "./server.ts";

const extensions = createExtensionsEnvironmentAtoms(connectionAtomRuntime);
const NO_EXTENSIONS = Atom.make(AsyncResult.initial<ExtensionsSnapshot>());

export function useExtensionAccess(environmentId: EnvironmentId) {
  const version = useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
    (config) => config?.environment.capabilities.betterT3ExtensionsVersion ?? 0,
  );
  const permitted = useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
    (config) => config?.managedPolicy?.limits?.extensions !== false,
  );
  const terminal = useEnvironmentScope(environmentId, AuthTerminalOperateScope);
  const operate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const allowed =
    useAtomValue(extensions.command.permissionAtom(environmentId)) &&
    terminal &&
    operate &&
    permitted;
  return {
    supported: version >= 1,
    gitSupported: version >= 2,
    projectScoped: version >= 3,
    allowed,
  };
}

export function useExtensions(environmentId: EnvironmentId, threadId?: ThreadId) {
  const access = useExtensionAccess(environmentId);
  const focused = useIsFocused();
  const foreground = useAppForeground();
  const subscription =
    access.supported && access.allowed && focused && foreground
      ? extensions.list({ environmentId, input: threadId ? { threadId } : {} })
      : NO_EXTENSIONS;
  return { ...access, subscription };
}

export async function sendExtensionCommand(
  environmentId: EnvironmentId,
  input: ExtensionsCommand,
): Promise<ExtensionsResult> {
  const config = appAtomRegistry.get(serverEnvironment.configValueAtom(environmentId));
  const version = config?.environment.capabilities.betterT3ExtensionsVersion ?? 0;
  if (
    version < 2 &&
    (input.op === "inspect" ||
      input.op.startsWith("git") ||
      input.commit ||
      input.replaceSource ||
      input.includeNpm === false)
  ) {
    throw new Error(m(msg("Update this server to use extensions.")));
  }
  if (
    version < 1 ||
    config?.managedPolicy?.limits?.extensions === false ||
    !readEnvironmentScope(environmentId, AuthTerminalOperateScope) ||
    !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
  ) {
    throw new Error(m(msg("This session cannot manage extensions.")));
  }
  const outcome = await runAtomCommand(
    appAtomRegistry,
    extensions.command,
    { environmentId, input },
    { reportFailure: false },
  );
  if (outcome._tag === "Failure") {
    throw new Error(
      errorDisplayMessage(squashAtomCommandFailure(outcome), m) ??
        m(msg("Extension request failed.")),
    );
  }
  return outcome.value;
}
