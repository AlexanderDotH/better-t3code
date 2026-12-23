import { ChangedFilesCard } from "../../components/chat/ChangedFilesTree";
import { type RunId } from "@t3tools/contracts";
import { TimelineRowActivityCtx } from "../../components/chat/timelineRowContext";
import { TimelineRowCtx } from "../../components/chat/timelineRowContext";
import { type TurnDiffSummary } from "../../types";
import { checkpointFileTotals } from "@t3tools/client-runtime/state/thread-checkpoints";
import { memo } from "react";
import { shouldAutoExpandChangedFiles } from "../../components/chat/changedFilesPresentation";
import { use } from "react";
import { useFileContextMenuHandler } from "../../fileContextMenu";
import { useProject } from "../../state/entities";
import { useState } from "react";
import { useThreadShell } from "../../state/entities";
import { useUiStateStore } from "~/uiStateStore";
export const AssistantChangedFilesSection = memo(function AssistantChangedFilesSection({
  turnSummary,
  routeThreadKey,
  resolvedTheme,
  onOpenTurnDiff,
}: {
  turnSummary: TurnDiffSummary | undefined;
  routeThreadKey: string;
  resolvedTheme: "light" | "dark";
  displayThreadKey?: string;
  onOpenTurnDiff: (runId: RunId, filePath?: string) => void;
}) {
  if (!turnSummary) return null;
  const checkpointFiles = turnSummary.files;
  if (checkpointFiles.length === 0) return null;

  return (
    <AssistantChangedFilesSectionInner
      turnSummary={turnSummary}
      checkpointFiles={checkpointFiles}
      routeThreadKey={routeThreadKey}
      resolvedTheme={resolvedTheme}
      onOpenTurnDiff={onOpenTurnDiff}
    />
  );
});

function AssistantChangedFilesSectionInner({
  turnSummary,
  checkpointFiles,
  routeThreadKey,
  resolvedTheme,
  onOpenTurnDiff,
}: {
  turnSummary: TurnDiffSummary;
  checkpointFiles: TurnDiffSummary["files"];
  routeThreadKey: string;
  resolvedTheme: "light" | "dark";
  displayThreadKey?: string;
  onOpenTurnDiff: (runId: RunId, filePath?: string) => void;
}) {
  const ctx = use(TimelineRowCtx);
  const persistedExpanded = useUiStateStore(
    (store) => store.threadChangedFilesExpandedById[routeThreadKey]?.[turnSummary.runId],
  );
  const setExpanded = useUiStateStore((store) => store.setThreadChangedFilesExpanded);
  const { latestRunId } = use(TimelineRowActivityCtx);
  const isLatestRun = latestRunId === turnSummary.runId;
  const [autoExpanded] = useState(() => shouldAutoExpandChangedFiles(checkpointFiles, isLatestRun));
  const [classicDirectoriesExpanded, setClassicDirectoriesExpanded] = useState(autoExpanded);
  const classic = ctx.chatVisualMode === "classic";
  const allDirectoriesExpanded = classic
    ? classicDirectoriesExpanded
    : (persistedExpanded ?? false);

  const thread = useThreadShell(ctx.threadRef);
  const activeProject = useProject(
    thread && thread.projectId
      ? { environmentId: thread.environmentId, projectId: thread.projectId }
      : null,
  );
  const onFileContextMenu = useFileContextMenuHandler(ctx.activeThreadEnvironmentId);

  return (
    <ChangedFilesCard
      runId={turnSummary.runId}
      files={checkpointFiles}
      totals={checkpointFileTotals(turnSummary)}
      {...(ctx.chatVisualMode === "better-t3"
        ? {
            compactPresentation: {
              expanded: allDirectoriesExpanded,
              motionEnabled: ctx.presentationMotion === true,
              onExpandedChange: (expanded: boolean) =>
                setExpanded(routeThreadKey, turnSummary.runId, expanded),
            },
          }
        : ctx.chatVisualMode === "classic"
          ? {
              classicPresentation: {
                expanded: persistedExpanded ?? (isLatestRun && autoExpanded),
                showCompactPreview: isLatestRun,
                onExpandedChange: (expanded: boolean) =>
                  setExpanded(routeThreadKey, turnSummary.runId, expanded),
              },
            }
          : {})}
      allDirectoriesExpanded={allDirectoriesExpanded}
      resolvedTheme={resolvedTheme}
      onToggleAllDirectories={() =>
        classic
          ? setClassicDirectoriesExpanded(!allDirectoriesExpanded)
          : setExpanded(routeThreadKey, turnSummary.runId, !allDirectoriesExpanded)
      }
      onOpenTurnDiff={onOpenTurnDiff}
      onFileContextMenu={(filePath, event) =>
        onFileContextMenu(
          {
            environmentId: ctx.activeThreadEnvironmentId,
            filePath,
            workspaceRoot: ctx.workspaceRoot,
            repositoryRoot: thread?.worktreePath == null ? activeProject?.workspaceRoot : undefined,
          },
          event,
        )
      }
    />
  );
}
