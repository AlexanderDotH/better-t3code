import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { extensionSwitchProject } from "@t3tools/client-runtime/state/extensions";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  AuthOrchestrationOperateScope,
  AuthTerminalOperateScope,
  type EnvironmentId,
  type ExtensionPackage,
  type ExtensionsCommand,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { useAtomCommand } from "~/state/use-atom-command";
import { useEnvironmentScope } from "~/state/session";
import { useQuietThreadShell } from "~/state/entities";
import { extensionsEnvironment } from "~/state/extensions";
import { serverEnvironment } from "~/state/server";
import { useEnvironmentQuery } from "~/state/query";
import { toastManager } from "../ui/toast";

export type ExtensionAction = ExtensionPackage["manifest"]["actions"][number];

export function useExtensionsAccess(environmentId: EnvironmentId | null) {
  const terminal = useEnvironmentScope(environmentId, AuthTerminalOperateScope);
  const operate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const version = useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
    (config) => config?.environment.capabilities.betterT3ExtensionsVersion ?? 0,
  );
  const disabled = useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
    (config) => config?.managedPolicy?.limits?.extensions === false,
  );
  return {
    supported: version >= 1,
    gitEnabled: version >= 2,
    projectScoped: version >= 3,
    disabled,
    allowed: terminal && operate && !disabled,
  };
}

export function useExtensionsCommand(environmentId: EnvironmentId) {
  const gt = useGT();
  const m = useMessages();
  const run = useAtomCommand(extensionsEnvironment.command, { reportFailure: false });
  return async (
    input: ExtensionsCommand,
    onFailure?: (message: string, cause: unknown) => void,
  ) => {
    const response = await run({ environmentId, input });
    if (response._tag === "Success") return response.value;
    const cause = squashAtomCommandFailure(response);
    const message = thrownErrorMessage(cause, m) || gt`Extension request failed`;
    if (onFailure) onFailure(message, cause);
    else toastManager.add({ type: "error", title: message });
    return null;
  };
}

export function useThreadExtensions(thread: ScopedThreadRef | null) {
  const access = useExtensionsAccess(thread?.environmentId ?? null);
  const shell = useQuietThreadShell(access.supported && access.allowed ? thread : null);
  const available = access.supported && access.allowed && !shell?.linkOrigin;
  const list = useEnvironmentQuery(
    thread && available
      ? extensionsEnvironment.list({
          environmentId: thread.environmentId,
          input: { threadId: thread.threadId },
        })
      : null,
  );
  const active =
    list.data?.packages.flatMap((pkg) => {
      const status = list.data?.statuses.find((item) => item.name === pkg.name);
      return status?.active && status.trusted ? [{ pkg, status }] : [];
    }) ?? [];
  const projectRef = extensionSwitchProject(access.projectScoped, shell);
  return { list, available, active, projectRef };
}

export function useExtensionCommands(thread: ScopedThreadRef | null) {
  const { active } = useThreadExtensions(thread);
  return active.flatMap(({ pkg }) =>
    pkg.manifest.contributes.includes("commands")
      ? pkg.manifest.actions.map((action) => ({ pkg, action }))
      : [],
  );
}

type Request = (pkg: ExtensionPackage, action?: ExtensionAction) => void;

const listeners = new Map<string, Request>();

export function registerChatExtensionHandler(thread: ScopedThreadRef, callback: Request) {
  const key = scopedThreadKey(thread);
  listeners.set(key, callback);
  return () => {
    if (listeners.get(key) === callback) listeners.delete(key);
  };
}

export function requestChatExtension(
  thread: ScopedThreadRef,
  pkg: ExtensionPackage,
  action?: ExtensionAction,
) {
  listeners.get(scopedThreadKey(thread))?.(pkg, action);
}
