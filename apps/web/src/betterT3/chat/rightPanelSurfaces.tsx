import { type EnvironmentId } from "@t3tools/contracts";
import { OnePasswordVaultBrowser } from "../../components/onePassword/OnePasswordVaultBrowser";
import { ProjectKnowledgePanel } from "../../components/project-knowledge/ProjectKnowledgePanel";
import { type ScopedThreadRef } from "@t3tools/contracts";
import { Suspense } from "react";
import { searchableSetting } from "../../components/settings/settingsSearch";
import { useNavigate } from "@tanstack/react-router";
import { useProject } from "../../state/entities";
import { useRightPanelStore } from "../../rightPanelStore";
import { useThreadProjection } from "../../state/entities";
export function VaultSurface({ environmentId }: { environmentId: EnvironmentId }) {
  const navigate = useNavigate();
  return (
    <Suspense fallback={null}>
      {/* Keyed so one environment's open item and shown values never carry into another's. */}
      <OnePasswordVaultBrowser
        key={environmentId}
        environmentId={environmentId}
        onOpenSettings={() =>
          void navigate({
            to: "/settings/better-t3",
            search: { environment: environmentId },
            hash: searchableSetting("one-password-vault").id,
            hashScrollIntoView: false,
          })
        }
      />
    </Suspense>
  );
}

export function ProjectKnowledgeSurface({
  threadRef,
  onAddContext,
}: {
  threadRef: ScopedThreadRef;
  onAddContext?: ((value: string) => void) | undefined;
}) {
  const navigate = useNavigate();
  const thread = useThreadProjection(threadRef);
  const projectId = thread?.projection.thread.projectId;
  const project = useProject(
    projectId ? { environmentId: threadRef.environmentId, projectId } : null,
  );
  if (!project) return null;
  return (
    <ProjectKnowledgePanel
      key={`${threadRef.environmentId}:${project.id}:${threadRef.threadId}`}
      environmentId={threadRef.environmentId}
      projectId={project.id}
      threadId={threadRef.threadId}
      onAddContext={onAddContext}
      onOpenSettings={() =>
        void navigate({
          to: "/settings/better-t3",
          search: { environment: threadRef.environmentId },
          hash: "knowledge.graph",
          hashScrollIntoView: false,
        })
      }
      onOpenSource={(path, line) =>
        useRightPanelStore.getState().openFile(threadRef, path, line ?? undefined)
      }
    />
  );
}
