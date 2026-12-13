import type { CSSProperties } from "react";
import { DeepPlanChecklist } from "./DeepPlanProgress";
import { formatDeepPlanForDisplay } from "@t3tools/client-runtime/deep-planning";
import type { DeepPlanRun } from "@t3tools/contracts";
import { useChatVisualMode } from "../../chatVisualModeSync";
import { useInterfaceTranslator } from "../../hooks/useInterfaceTranslator";
import { useBetterT3DeviceFeature } from "../../hooks/useBetterT3Feature";
import { ChatSizeMotion } from "./ChatSizeMotion";
import { proposedPlanTitle, stripDisplayedPlanMarkdown } from "@t3tools/shared/proposedPlanText";
import { msg, T, useGT, useMessages, Var } from "gt-react";
import { memo, useState, useId, type ComponentProps, type ReactNode } from "react";
import { AssistantCitationSource } from "./AssistantCitationSource";
import { findRevealRef } from "./markdownFindContext";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthFilesystemWriteScope,
  type EnvironmentId,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import {
  buildCollapsedProposedPlanPreviewMarkdown,
  buildProposedPlanMarkdownFilename,
  downloadPlanAsTextFile,
  normalizePlanMarkdownForExport,
} from "../../proposedPlan";
import ChatMarkdown from "../ChatMarkdown";
import { EllipsisIcon } from "lucide-react";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { cn } from "~/lib/utils";
import { Badge } from "../ui/badge";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { projectEnvironment } from "~/state/projects";
import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { useAtomCommand } from "~/state/use-atom-command";
import { readEnvironmentScope, useEnvironmentScope } from "~/state/session";

export const ProposedPlanCard = memo(function ProposedPlanCard({
  planMarkdown,
  environmentId,
  threadRef,
  cwd,
  workspaceRoot,
  findActive = false,
  citationSource,
  deepPlan,
  actions,
  variant = "plan",
}: {
  planMarkdown: string;
  deepPlan?: DeepPlanRun | undefined;
  /** Icon actions shown before the plan menu, such as forking from this plan. */
  actions?: ReactNode;
  variant?: "plan" | "deep-plan";
  environmentId: EnvironmentId;
  threadRef?: ScopedThreadRef | undefined;
  cwd: string | undefined;
  workspaceRoot: string | undefined;
  findActive?: boolean;
  citationSource?: Omit<ComponentProps<typeof AssistantCitationSource>, "children">;
}) {
  const gt = useGT();
  const messages = useMessages();
  const translator = useInterfaceTranslator();
  const better = useChatVisualMode() === "better-t3";
  const isDeepPlan = variant === "deep-plan" || Boolean(deepPlan);
  const classicBubbleOnly = useBetterT3DeviceFeature("chat.classicBubbleOnly");
  const accentedPlanBubble = better || isDeepPlan || classicBubbleOnly;
  const [expanded, setExpanded] = useState(false);
  const expandKey =
    citationSource?.request?.citation.messageId === citationSource?.messageId
      ? (citationSource?.request?.key ?? null)
      : null;
  // A row remounted after its jump landed must not reopen a plan the user collapsed.
  const [lastExpandKey, setLastExpandKey] = useState<string | null>(() =>
    citationSource?.request?.activationRef.current.scrolled ? expandKey : null,
  );
  if (expandKey !== lastExpandKey) {
    setLastExpandKey(expandKey);
    if (expandKey !== null) setExpanded(true);
  }
  const canWriteFiles = useEnvironmentScope(environmentId, AuthFilesystemWriteScope);
  const [isSaveDialogOpen, setIsSaveDialogOpen] = useState(false);
  const [lastSavePath, setLastSavePath] = useState("");
  const [isSavingToWorkspace, setIsSavingToWorkspace] = useState(false);
  const writeProjectFile = useAtomCommand(projectEnvironment.writeFile, {
    reportFailure: false,
  });
  const { copyToClipboard, isCopied } = useCopyToClipboard({
    target: {
      target: "plan",
      unavailableMessage: msg("Clipboard API is unavailable while copying plan."),
      failureMessage: msg("Failed to copy plan to the clipboard."),
    },
    onError: (error) => {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Could not copy plan`,
          description:
            error instanceof Error ? error.message : gt`An error occurred while copying.`,
        }),
      );
    },
  });
  const title = deepPlan?.plan?.goal ?? proposedPlanTitle(planMarkdown) ?? gt`Proposed plan`;
  const bodyMarkdown = deepPlan?.plan
    ? formatDeepPlanForDisplay(deepPlan, translator, { includeImplementation: false })
    : planMarkdown;
  const lineCount = bodyMarkdown.split(/\r\n?|\n/).length;
  const canCollapse = bodyMarkdown.length > 900 || lineCount > 20;
  const displayedPlanMarkdown = stripDisplayedPlanMarkdown(bodyMarkdown);
  const collapsedPreview = canCollapse
    ? buildCollapsedProposedPlanPreviewMarkdown(bodyMarkdown, { maxLines: 10 }, messages)
    : null;
  const isCollapsed = canCollapse && !expanded;
  // Mount clipped plans during find to count hidden matches without revealing them.
  const showPreview = isCollapsed && !findActive;
  const revealRef = findRevealRef(() => setExpanded(true));
  const downloadFilename = buildProposedPlanMarkdownFilename(planMarkdown);
  const saveContents = normalizePlanMarkdownForExport(planMarkdown);

  const handleDownload = () => {
    downloadPlanAsTextFile(downloadFilename, saveContents);
  };

  const handleCopyPlan = () => {
    copyToClipboard(saveContents);
  };

  const openSaveDialog = () => {
    if (!canWriteFiles) return;
    if (!workspaceRoot) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Workspace path is unavailable`,
          description: gt`This thread does not have a workspace path to save into.`,
        }),
      );
      return;
    }
    setIsSaveDialogOpen(true);
  };

  const handleSaveToWorkspace = (savePath: string) => {
    const relativePath = savePath.trim();
    if (!workspaceRoot || !readEnvironmentScope(environmentId, AuthFilesystemWriteScope)) {
      return;
    }
    if (!relativePath) {
      toastManager.add({
        type: "warning",
        title: gt`Enter a workspace path`,
      });
      return;
    }

    setLastSavePath(savePath);
    setIsSavingToWorkspace(true);
    void (async () => {
      const result = await writeProjectFile({
        environmentId,
        input: {
          cwd: workspaceRoot,
          relativePath,
          contents: saveContents,
        },
      });
      setIsSavingToWorkspace(false);
      if (result._tag === "Success") {
        setIsSaveDialogOpen(false);
        toastManager.add({
          type: "success",
          title: gt`Plan saved to workspace`,
          description: result.value.relativePath,
        });
        return;
      }
      if (!isAtomCommandInterrupted(result)) {
        const error = squashAtomCommandFailure(result);
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: gt`Could not save plan`,
            description:
              error instanceof Error ? error.message : gt`An error occurred while saving.`,
          }),
        );
      }
    })();
  };

  return (
    <div
      data-plan-kind={isDeepPlan ? "deep-plan" : "plan"}
      data-chat-tone={better ? (isDeepPlan ? "warning" : "info") : undefined}
      className={cn(
        "rounded-2xl border p-4 sm:p-5",
        accentedPlanBubble ? "border-primary/35 bg-primary/10" : "border-border/80 bg-card/70",
        better && "better-chat-bubble better-chat-status better-chat-plan",
      )}
      style={isDeepPlan ? DEEP_PLAN_ACCENT : undefined}
    >
      <ChatSizeMotion>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2">
            <Badge
              variant={accentedPlanBubble ? "label" : "secondary"}
              style={accentedPlanBubble ? PLAN_BADGE_ACCENT : undefined}
            >
              {isDeepPlan ? gt`Deep Plan` : gt({ context: "badge, noun" })`Plan`}
            </Badge>
            <h3
              data-thread-find-text="true"
              className={cn(
                "truncate text-sm font-medium",
                accentedPlanBubble ? "text-primary" : "text-foreground",
              )}
            >
              {title}
            </h3>
          </div>
          <div className="flex shrink-0 items-center gap-0.5">
            {actions}
            <Menu>
              <MenuTrigger
                render={<Button aria-label={gt`Plan actions`} size="icon-xs" variant="outline" />}
              >
                <EllipsisIcon aria-hidden="true" className="size-4" />
              </MenuTrigger>
              <MenuPopup align="end">
                <MenuItem onClick={handleCopyPlan}>
                  {isCopied ? gt`Copied!` : gt`Copy to clipboard`}
                </MenuItem>
                <MenuItem onClick={handleDownload}>
                  <T>Download as markdown</T>
                </MenuItem>
                <MenuItem
                  onClick={openSaveDialog}
                  disabled={!canWriteFiles || !workspaceRoot || isSavingToWorkspace}
                >
                  <T>Save to workspace</T>
                </MenuItem>
              </MenuPopup>
            </Menu>
          </div>
        </div>
        <div className="mt-4">
          <div
            ref={revealRef}
            className={cn("relative", isCollapsed && "max-h-104 overflow-hidden")}
            // A mask fades into any card tint, including the accented and Better T3 bubbles.
            style={isCollapsed ? COLLAPSED_PLAN_FADE : undefined}
            data-thread-find-text="true"
            data-thread-find-fold={isCollapsed ? "" : undefined}
          >
            {showPreview ? (
              <ChatMarkdown
                text={collapsedPreview ?? ""}
                cwd={cwd}
                environmentId={environmentId}
                threadRef={threadRef}
                isStreaming={false}
                headingLevelOffset={3}
              />
            ) : citationSource ? (
              <AssistantCitationSource {...citationSource}>
                <ChatMarkdown
                  text={displayedPlanMarkdown}
                  cwd={cwd}
                  environmentId={environmentId}
                  threadRef={threadRef}
                  isStreaming={false}
                  headingLevelOffset={3}
                />
              </AssistantCitationSource>
            ) : (
              <ChatMarkdown
                text={displayedPlanMarkdown}
                cwd={cwd}
                environmentId={environmentId}
                threadRef={threadRef}
                isStreaming={false}
                headingLevelOffset={3}
              />
            )}
          </div>
          {canCollapse ? (
            <div className="mt-4 flex justify-center">
              <Button
                size="sm"
                variant="outline"
                data-scroll-anchor-ignore
                onClick={() => setExpanded((value) => !value)}
              >
                {expanded ? gt`Collapse plan` : gt`Expand plan`}
              </Button>
            </div>
          ) : null}
        </div>
        {deepPlan?.plan ? (
          <div className="mt-4 border-t border-primary/20 pt-3">
            <DeepPlanChecklist
              run={deepPlan}
              environmentId={environmentId}
              threadId={threadRef?.threadId ?? deepPlan.threadId}
              placement="plan"
            />
          </div>
        ) : null}
        <Dialog
          open={isSaveDialogOpen}
          onOpenChange={(open) => {
            if (!isSavingToWorkspace) {
              setIsSaveDialogOpen(open);
            }
          }}
        >
          <DialogPopup className="max-w-xl">
            <SavePlanToWorkspaceForm
              initialPath={lastSavePath || downloadFilename}
              placeholder={downloadFilename}
              workspaceRoot={workspaceRoot}
              canWriteFiles={canWriteFiles}
              saving={isSavingToWorkspace}
              onCancel={() => setIsSaveDialogOpen(false)}
              onSave={handleSaveToWorkspace}
            />
          </DialogPopup>
        </Dialog>
      </ChatSizeMotion>
    </div>
  );
});

// A deep plan recolors the card's primary accent, so its badge, title and buttons follow.
const DEEP_PLAN_ACCENT = {
  "--primary": "var(--deep-plan)",
  "--primary-foreground": "var(--deep-plan-foreground)",
  "--ring": "var(--deep-plan)",
} as CSSProperties;

const PLAN_BADGE_ACCENT = { "--label": "var(--primary)" } as CSSProperties;

const COLLAPSED_PLAN_FADE = {
  maskImage: "linear-gradient(to bottom, black calc(100% - 6rem), transparent)",
} satisfies CSSProperties;

function SavePlanToWorkspaceForm({
  initialPath,
  placeholder,
  workspaceRoot,
  canWriteFiles,
  saving,
  onCancel,
  onSave,
}: {
  initialPath: string;
  placeholder: string;
  workspaceRoot: string | undefined;
  canWriteFiles: boolean;
  saving: boolean;
  onCancel: () => void;
  onSave: (path: string) => void;
}) {
  const gt = useGT();
  const [savePath, setSavePath] = useState(initialPath);
  const savePathInputId = useId();
  return (
    <form
      className="flex min-h-0 flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        if (canWriteFiles && !saving) onSave(savePath);
      }}
    >
      <DialogHeader>
        <DialogTitle>
          <T>Save plan to workspace</T>
        </DialogTitle>
        <DialogDescription>
          {workspaceRoot !== undefined ? (
            <T>
              Enter a path relative to{" "}
              <code>
                <Var>{workspaceRoot}</Var>
              </code>
              .
            </T>
          ) : (
            <T>
              Enter a path relative to <code>the workspace</code>.
            </T>
          )}
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <label htmlFor={savePathInputId} className="grid gap-1.5">
          <span className="text-xs font-medium text-foreground">
            <T>Workspace path</T>
          </span>
          <Input
            id={savePathInputId}
            value={savePath}
            onChange={(event) => setSavePath(event.target.value)}
            placeholder={placeholder}
            spellCheck={false}
            disabled={saving}
          />
        </label>
      </DialogPanel>
      <DialogFooter>
        <Button variant="outline" size="sm" onClick={onCancel} disabled={saving}>
          <T>Cancel</T>
        </Button>
        <Button type="submit" size="sm" disabled={!canWriteFiles || saving}>
          {saving ? gt`Saving...` : gt`Save`}
        </Button>
      </DialogFooter>
    </form>
  );
}
