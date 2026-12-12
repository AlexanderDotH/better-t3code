import { useAtomValue } from "@effect/atom-react";
import { useGT } from "gt-react-native";
import { createExtensionsEnvironmentAtoms } from "@t3tools/client-runtime/state/extensions";
import {
  AuthTerminalOperateScope,
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type ExtensionsCommand,
  type ThreadId,
} from "@t3tools/contracts";

import { connectionAtomRuntime } from "../connection/runtime";
import { useEnvironmentServerConfig } from "./entities";
import { formatEnvironmentQueryError, useEnvironmentQuery } from "./query";
import { useEnvironmentScope } from "./session";
import { useAtomCommand } from "./use-atom-command";

const extensions = createExtensionsEnvironmentAtoms(connectionAtomRuntime);

export function useExtensions(environmentId: EnvironmentId | null, threadId?: ThreadId) {
  const config = useEnvironmentServerConfig(environmentId);
  const version = config?.environment.capabilities.betterT3ExtensionsVersion ?? 0;
  const supported = version >= 1;
  const gt = useGT();
  const permitted = useAtomValue(extensions.command.permissionAtom(environmentId));
  const terminal = useEnvironmentScope(environmentId, AuthTerminalOperateScope);
  const operate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const enabled =
    supported &&
    permitted &&
    terminal &&
    operate &&
    config?.managedPolicy?.limits?.extensions !== false;
  const list = useEnvironmentQuery(
    enabled && environmentId
      ? extensions.list({ environmentId, input: threadId ? { threadId } : {} })
      : null,
  );
  const execute = useAtomCommand(extensions.command, { reportFailure: false });
  const run = async (input: ExtensionsCommand, signal?: AbortSignal) => {
    if (!environmentId || !enabled)
      throw new Error(gt`You need chat and terminal access to manage extensions.`);
    const result = await execute(
      {
        environmentId,
        input: threadId ? { ...input, threadId } : input,
      },
      signal ? { signal } : undefined,
    );
    if (result._tag === "Failure") throw new Error(formatEnvironmentQueryError(result.cause));
    return result.value;
  };
  return {
    ...list,
    run,
    enabled,
    supported,
    supportsGit: version >= 2,
    environmentId,
    threadId,
    label: config?.environment.label ?? environmentId,
  };
}

export type ExtensionsSession = ReturnType<typeof useExtensions>;
