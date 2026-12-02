import { isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import { useState } from "react";

import { onePasswordVaultEnvironment } from "~/state/onePasswordVault";
import { useAtomCommand } from "~/state/use-atom-command";

/** Starts a load or reload. The status subscription reports how it ends. */
export function useOnePasswordVaultReload(environmentId: EnvironmentId) {
  const reload = useAtomCommand(onePasswordVaultEnvironment.reload, { reportFailure: false });
  const [starting, setStarting] = useState(false);
  const [startFailed, setStartFailed] = useState(false);
  const start = async () => {
    setStarting(true);
    setStartFailed(false);
    const result = await reload({ environmentId, input: {} });
    setStarting(false);
    setStartFailed(result._tag === "Failure" && !isAtomCommandInterrupted(result));
  };
  return { start, starting, startFailed };
}
