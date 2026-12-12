import { RegistryContext } from "@effect/atom-react";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { AgentAppId, AgentAppManifest, EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useContext, useEffect, useState } from "react";

import { useNewThreadHandler } from "../../hooks/useHandleNewThread";
import { useScratchProject } from "../../hooks/useScratchProject";
import { agentAppEditThreads, agentAppsEnvironment } from "../../state/agentApps";
import { readThreadShell } from "../../state/entities";
import { toastManager } from "../ui/toast";
import { agentAppChatPrompt, agentAppErrorText } from "./agentApps.logic";

export function useAgentAppManifest(
  environmentId: EnvironmentId,
  appId: AgentAppId,
  updatedAt: string | undefined,
) {
  const registry = useContext(RegistryContext);
  const [loaded, setLoaded] = useState<{
    revision: string;
    manifest: AgentAppManifest | null;
    loadError: string | null;
  } | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetch the saved document when the visible app's revision changes
  useEffect(() => {
    if (updatedAt === undefined) return;
    const controller = new AbortController();
    void runAtomCommand(
      registry,
      agentAppsEnvironment.get,
      { environmentId, input: { id: appId } },
      { reportFailure: false, signal: controller.signal },
    ).then((result) => {
      if (controller.signal.aborted) return;
      setLoaded(
        result._tag === "Failure"
          ? {
              revision: updatedAt,
              manifest: null,
              loadError: agentAppErrorText(squashAtomCommandFailure(result)),
            }
          : { revision: updatedAt, manifest: result.value, loadError: null },
      );
    });
    return () => controller.abort();
  }, [registry, environmentId, appId, updatedAt]);

  return loaded && loaded.revision === updatedAt ? loaded : { manifest: null, loadError: null };
}

export function useEditAgentAppInChat() {
  const gt = useGT();
  const handleNewThread = useNewThreadHandler();
  const { openScratchProject } = useScratchProject();
  return async (
    environmentId: EnvironmentId,
    manifest: AgentAppManifest,
    request: string | null = null,
  ) => {
    const source =
      manifest.sourceThreadId === undefined
        ? null
        : readThreadShell(scopeThreadRef(environmentId, manifest.sourceThreadId));
    const projectRef = source
      ? scopeProjectRef(environmentId, source.projectId)
      : await openScratchProject(environmentId).then((project) =>
          project ? scopeProjectRef(project.environmentId, project.id) : null,
        );
    if (projectRef === null) return;
    const started = await handleNewThread(projectRef, {
      prompt: agentAppChatPrompt({ ...manifest, agents: manifest.agents === true }, request),
    }).catch(() => null);
    if (started === null) {
      toastManager.add({ type: "error", title: gt`Could not open a new thread.` });
      return;
    }
    agentAppEditThreads.remember(started.threadId, manifest.id);
  };
}
