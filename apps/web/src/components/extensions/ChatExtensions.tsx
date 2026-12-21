import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  extensionAgentPrompt,
  extensionSteps,
  extensionViewDocument,
} from "@t3tools/client-runtime/state/extensions";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  createKeybindingShortcutMatcher,
  parseKeybindingShortcut,
} from "@t3tools/shared/keybindings";
import {
  ExtensionsError,
  type ExtensionPackage,
  type ExtensionStatus,
  type ExtensionsCommand,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import {
  ArrowUpRightIcon,
  BlocksIcon,
  CheckIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  CopyIcon,
  RefreshCwIcon,
  ShieldAlertIcon,
  TerminalIcon,
} from "lucide-react";
import { use, useEffect, useState } from "react";
import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { useHtmlRenderTheme } from "~/hooks/useHtmlRenderTheme";
import { useStableCallback } from "~/hooks/useStableCallback";
import { isEditableFocused } from "~/lib/editableFocus";
import { isTerminalFocused } from "~/lib/terminalFocus";
import { cn, newMessageId } from "~/lib/utils";
import { ensureLocalApi } from "~/localApi";
import { readThreadShell, useProject } from "~/state/entities";
import { threadEnvironment } from "~/state/threads";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { registerCommands } from "~/shortcuts/dispatcher";
import { useEnvironment } from "~/state/environments";
import { BackgroundThreadContext } from "../chat/backgroundThread";
import { ThreadDetailsControl } from "../chat/ThreadDetailsControl";
import { ThreadDetailsSection } from "../chat/ThreadDetailsSection";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuShortcut,
  MenuTrigger,
} from "../ui/menu";
import { Spinner } from "../ui/spinner";
import { Switch } from "../ui/switch";
import { toastManager } from "../ui/toast";
import { ExtensionTrustDialog } from "./ExtensionTrustDialog";
import { ExtensionView, type ExtensionActionReply } from "./ExtensionView";
import {
  registerChatExtensionHandler,
  requestChatExtension,
  useThreadExtensions,
  useExtensionsCommand,
  type ExtensionAction,
} from "./useExtensions";

type Active = ReturnType<typeof useThreadExtensions>["active"][number];
const isExtensionsError = Schema.is(ExtensionsError);

type Step = NonNullable<ExtensionStatus["steps"]>[number];

const stepFill: Record<Step["state"], string> = {
  done: "bg-success",
  active: "bg-info",
  failed: "bg-destructive",
  skipped: "bg-muted-foreground/25",
  pending: "bg-muted-foreground/25",
};

function StepChips({ steps }: { steps: readonly Step[] }) {
  return (
    <span className="inline-flex items-center gap-1">
      {steps.map((step) => (
        <span
          key={step.label}
          className={cn(
            "rounded px-1 text-3xs font-medium tabular-nums",
            step.state === "done"
              ? "bg-success/10 text-success-foreground"
              : step.state === "active"
                ? "bg-info/10 text-info-foreground"
                : step.state === "failed"
                  ? "bg-destructive/10 text-destructive-foreground"
                  : step.state === "skipped"
                    ? "text-muted-foreground line-through"
                    : "bg-muted text-muted-foreground",
          )}
        >
          {step.label}
        </span>
      ))}
    </span>
  );
}

function Steps({ status, className }: { status: ExtensionStatus; className: string }) {
  const gt = useGT();
  const steps = status.steps ?? [];
  const { chips, finished, unfinished } = extensionSteps(steps);
  if (chips) return <StepChips steps={steps} />;
  if (!unfinished) return null;
  return (
    <span
      role="img"
      aria-label={gt`${{ finished }} of ${{ total: steps.length }} steps done`}
      className={cn("flex gap-0.5", className)}
    >
      {steps.map((step) => (
        <span
          key={step.label}
          className={cn("h-1 min-w-0 flex-1 rounded-full", stepFill[step.state])}
        />
      ))}
    </span>
  );
}

function StepList({ steps }: { steps: readonly Step[] }) {
  return (
    <ul className="space-y-1.5 text-sm">
      {steps.map((step) => (
        <li key={step.label} className="flex items-baseline gap-2.5">
          <span className={cn("size-1.5 shrink-0 rounded-full", stepFill[step.state])} />
          <span
            className={cn(
              "min-w-0 wrap-anywhere",
              step.state === "failed" && "text-destructive-foreground",
              step.state === "pending" && "text-muted-foreground",
              step.state === "skipped" && "text-muted-foreground line-through",
            )}
          >
            {step.label}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function ChatExtensionDetails({ thread }: { thread: ScopedThreadRef }) {
  const gt = useGT();
  const { active } = useThreadExtensions(thread);
  const rows = active.filter(({ pkg }) => pkg.manifest.contributes.includes("chat.details"));
  if (!rows.length) return null;
  return (
    <ThreadDetailsSection title={gt`Extensions`} headingId="thread-extensions-heading">
      <div>
        {rows.map(({ pkg, status }) => (
          <div key={pkg.name}>
            <ThreadDetailsControl
              size="xs"
              variant="ghost"
              onClick={() => requestChatExtension(thread, pkg)}
            >
              <BlocksIcon />
              <span className="line-clamp-2 min-w-0 flex-1 text-start leading-4.5 wrap-anywhere">
                {status.title || pkg.manifest.title}
              </span>
              <ChevronRightIcon />
            </ThreadDetailsControl>
            <div className="space-y-1.5 ps-9 pe-2.5 pb-1 text-xs text-muted-foreground">
              <Steps status={status} className="w-full" />
              <p className="line-clamp-2 whitespace-pre-wrap wrap-anywhere">
                {status.error ?? status.detail ?? extensionSteps(status.steps).current?.label}
              </p>
            </div>
          </div>
        ))}
      </div>
    </ThreadDetailsSection>
  );
}

export function useComposerExtensionActions(thread: ScopedThreadRef | null, compact: boolean) {
  const gt = useGT();
  const { active } = useThreadExtensions(thread);
  const rows = active.filter(({ pkg }) => pkg.manifest.contributes.includes("chat.composer"));
  if (!thread || !rows.length) return null;
  const items = rows.map(({ pkg, status }) => (
    <div key={pkg.name}>
      <MenuItem onClick={() => requestChatExtension(thread, pkg)}>{pkg.manifest.title}</MenuItem>
      {pkg.manifest.actions
        .filter((action) => !action.requiresInput)
        .map((action) => (
          <MenuItem
            key={action.id}
            disabled={status.busy}
            onClick={() => requestChatExtension(thread, pkg, action)}
          >
            {action.title}
            {action.shortcut && <MenuShortcut>{action.shortcut}</MenuShortcut>}
          </MenuItem>
        ))}
    </div>
  ));
  if (compact) {
    return (
      <MenuGroup>
        <MenuGroupLabel>{gt`Extension actions`}</MenuGroupLabel>
        {items}
      </MenuGroup>
    );
  }
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            type="button"
            size="icon-sm"
            variant="ghost-muted"
            data-footer-action="extensions"
            aria-label={gt`Extension actions`}
          />
        }
      >
        <BlocksIcon />
      </MenuTrigger>
      <MenuPopup align="start" side="top">
        {items}
      </MenuPopup>
    </Menu>
  );
}

export function ChatExtensions({
  thread,
  onTerminal,
}: {
  thread: ScopedThreadRef;
  onTerminal: () => void;
}) {
  const background = use(BackgroundThreadContext);
  if (background) return null;
  return (
    <ChatExtensionsHost key={scopedThreadKey(thread)} thread={thread} onTerminal={onTerminal} />
  );
}

export function ChatExtensionsHost({
  view,
  thread,
  onTerminal,
}: {
  view?: string;
  thread: ScopedThreadRef;
  onTerminal: () => void;
}) {
  const { threadId, environmentId } = thread;
  const gt = useGT();
  const navigate = useNavigate();
  const environment = useEnvironment(environmentId);
  const { available, list, active, projectRef } = useThreadExtensions(thread);
  const project = useProject(projectRef);
  const projectName =
    projectRef && (project?.isScratch ? gt`No project` : (project?.title ?? projectRef.projectId));
  const command = useExtensionsCommand(environmentId);
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  const [draft, setDraft] = useState<{ digest: string; action: string; text: string } | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  const [review, setReview] = useState<ExtensionPackage | null>(null);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const requestTrust = (pkg: ExtensionPackage) => {
    setMenuOpen(false);
    setReviewError(null);
    setReview(pkg);
  };
  const [selected, setSelected] = useState<string | null>(view ?? null);
  const [busy, setBusy] = useState(false);
  const [output, setOutput] = useState<{ digest: string; value: unknown } | null>(null);
  const [decision, setDecision] = useState<{
    digest: string;
    action: string;
    result: unknown;
    error?: string;
  } | null>(null);
  // A reconnect can confirm activation through the subscription even if the command reply was lost.
  if (review && !busy && active.some(({ pkg }) => pkg.digest === review.digest)) {
    setSelected(review.digest);
    setReview(null);
  }
  const current = active.find(({ pkg }) => pkg.digest === selected);
  const reviewMessage = current && draft?.digest === current.pkg.digest ? draft : null;
  const finishMessage = (sent: boolean) => {
    if (!reviewMessage) return;
    setDecision({ digest: reviewMessage.digest, action: reviewMessage.action, result: { sent } });
    setDraft(null);
  };
  const sendMessage = async () => {
    if (!reviewMessage || busy) return;
    const shell = readThreadShell(thread);
    if (!shell || shell.linkOrigin) {
      setSendError(gt`Messages from apps need a started thread.`);
      return;
    }
    setBusy(true);
    setSendError(null);
    const response = await startTurn({
      environmentId,
      input: {
        threadId,
        message: {
          messageId: newMessageId(),
          role: "user",
          text: reviewMessage.text,
          attachments: [],
        },
        runtimeMode: shell.runtimeMode,
        interactionMode: shell.interactionMode,
        dispatchMode: "queue",
      },
    });
    setBusy(false);
    if (response._tag === "Failure") {
      const error = squashAtomCommandFailure(response);
      setSendError(error instanceof Error ? error.message : gt`Could not send the app's message.`);
      return;
    }
    finishMessage(true);
  };
  const first = active.find(
    ({ pkg, status }) => status.error || pkg.manifest.contributes.includes("chat.header"),
  );
  const approval = active.find((item) => item.status.pending !== undefined);
  const pending = approval?.status.pending;
  const label = environment?.label || environmentId;
  const activate = async (pkg: ExtensionPackage, enabled: boolean) => {
    if (busy) return;
    setBusy(true);
    setReviewError(null);
    const reply = await command(
      {
        op: enabled ? "activate" : "deactivate",
        threadId,
        ...(projectRef ? { projectId: projectRef.projectId } : {}),
        name: pkg.name,
        digest: pkg.digest,
      },
      review ? setReviewError : undefined,
    );
    setBusy(false);
    if (!reply) return;
    setReview(null);
    if (enabled) setSelected(pkg.digest);
    else setSelected(null);
  };
  const runAction = async (
    pkg: ExtensionPackage,
    input: ExtensionsCommand,
  ): Promise<ExtensionActionReply> => {
    let error = gt`Extension action failed or was cancelled.`;
    const reply = await command(input, (message, cause) => {
      // Only package errors belong in the sandbox. Connection diagnostics stay in T3.
      if (isExtensionsError(cause)) {
        error = message;
        if (
          current?.pkg.digest === pkg.digest &&
          current.status.html &&
          pkg.manifest.contributes.includes("views")
        )
          return;
      }
      toastManager.add({ type: "error", title: message });
    });
    return reply ?? { error };
  };
  const approve = async (item: Active, token: string, accept: boolean) => {
    if (busy) return;
    setBusy(true);
    const reply = await runAction(item.pkg, {
      op: accept ? "approve" : "reject",
      name: item.pkg.name,
      threadId,
      token,
    });
    setBusy(false);
    if (item.status.pending)
      setDecision({
        digest: item.pkg.digest,
        action: item.status.pending.action,
        result: reply.result,
        ...(reply.error ? { error: reply.error } : !accept ? { error: gt`Action declined.` } : {}),
      });
    if (!reply.error && accept) {
      setOutput({ digest: item.pkg.digest, value: reply.result });
      toastManager.add({
        type: "success",
        title: gt`Approved ${{ name: item.pkg.manifest.title }} action`,
      });
    }
  };
  const invoke = async (
    pkg: ExtensionPackage,
    action: ExtensionAction,
    args: Record<string, unknown>,
  ): Promise<ExtensionActionReply | null> => {
    if (
      reviewMessage ||
      !active.some(
        (item) => item.pkg.digest === pkg.digest && !item.status.busy && !item.status.pending,
      )
    )
      return null;
    const reply = await runAction(pkg, {
      op: "action",
      threadId,
      name: pkg.name,
      action: action.id,
      args,
      digest: pkg.digest,
    });
    if (!reply.error && !reply.pending) {
      const text = extensionAgentPrompt(pkg, action.id, reply.result);
      if (text) {
        setSendError(null);
        setDraft({ digest: pkg.digest, action: action.id, text });
        return { pending: true };
      }
      setOutput({ digest: pkg.digest, value: reply.result });
    }
    return reply;
  };
  const open = useStableCallback((pkg: ExtensionPackage, action?: ExtensionAction) => {
    if (!active.some((entry) => entry.pkg.digest === pkg.digest)) return;
    setDraft(null);
    setDecision(null);
    setOutput(null);
    setSelected(pkg.digest);
    if (action && !action.requiresInput) void invoke(pkg, action, {});
  });
  const shortcuts = active.flatMap(({ pkg }) =>
    pkg.manifest.contributes.includes("commands")
      ? pkg.manifest.actions.flatMap((action) => {
          const shortcut = action.shortcut ? parseKeybindingShortcut(action.shortcut) : null;
          return shortcut &&
            (shortcut.modKey || shortcut.metaKey || shortcut.ctrlKey || shortcut.altKey)
            ? [{ pkg, action, shortcut }]
            : [];
        })
      : [],
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- only the current chat receives palette and detail-panel actions
  useEffect(() => registerChatExtensionHandler(thread, open), [thread, open]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- extension shortcuts yield to existing T3 bindings and focused editors
  useEffect(() => {
    if (!shortcuts.length) return;
    return registerCommands(
      {},
      {
        observe: (event, consumed) => {
          if (
            consumed ||
            event.repeat ||
            event.isComposing ||
            isEditableFocused(event.target) ||
            isTerminalFocused() ||
            document.querySelector('[role="dialog"], [role="alertdialog"]')
          )
            return;
          const matcher = createKeybindingShortcutMatcher(event, navigator.platform);
          const entry = shortcuts.find(({ shortcut }) => matcher.matches(shortcut));
          if (entry) {
            event.preventDefault();
            open(entry.pkg, entry.action);
          }
        },
      },
    );
  }, [shortcuts, open]);
  if (!available) return null;
  return (
    <div
      className={
        view
          ? "flex min-w-0 flex-col gap-3"
          : "flex min-w-0 shrink items-center gap-1 [-webkit-app-region:no-drag]"
      }
    >
      {view ? (
        <div className="flex items-center justify-between gap-2">
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              void navigate({ to: "/extensions", search: { environment: environmentId } })
            }
          >{gt`Manage extensions`}</Button>
          {!current && (
            <span className="text-sm text-muted-foreground">
              {list.isPending ? gt`Loading…` : gt`Extensions unavailable`}
            </span>
          )}
          <Button size="sm" variant="outline" onClick={onTerminal}>{gt`Back`}</Button>
        </div>
      ) : (
        <>
          {first && (
            <div className="hidden min-w-0 overflow-hidden @2xl/chat-column:flex">
              <Button
                variant="ghost-muted"
                size="xs"
                onClick={() => open(first.pkg)}
                title={first.status.detail ?? first.pkg.manifest.title}
              >
                {first.status.busy ? (
                  <Spinner />
                ) : first.status.error ? (
                  <CircleAlertIcon className="text-destructive-foreground" />
                ) : null}
                <span className="max-w-28 truncate">
                  {first.status.title || first.pkg.manifest.title}
                </span>
                <span className="hidden @4xl/chat-column:contents">
                  <Steps status={first.status} className="w-14" />
                </span>
              </Button>
            </div>
          )}
          <Menu open={menuOpen} onOpenChange={setMenuOpen}>
            <MenuTrigger
              render={
                <Button
                  variant="outline"
                  size="icon-xs"
                  aria-label={gt`Chat extensions`}
                  title={gt`Chat extensions`}
                />
              }
            >
              <BlocksIcon />
            </MenuTrigger>
            <MenuPopup align="end">
              {list.error && <MenuItem onClick={list.refresh}>{gt`Retry`}</MenuItem>}
              <MenuGroup>
                {projectName !== null && !!list.data?.packages.length && (
                  <MenuGroupLabel>
                    <span className="block max-w-56 wrap-anywhere">{gt`For all chats in “${{ project: projectName }}”`}</span>
                  </MenuGroupLabel>
                )}
                {list.data?.packages.map((pkg) => {
                  const status = list.data?.statuses.find((item) => item.name === pkg.name);
                  const isActive = status?.active && status.trusted;
                  return (
                    <div key={pkg.name} className="flex items-center gap-2 pe-2">
                      <div className="flex-1">
                        <MenuItem
                          onClick={() => {
                            if (isActive) open(pkg);
                            else if (status?.trusted) void activate(pkg, true);
                            else requestTrust(pkg);
                          }}
                        >
                          {pkg.manifest.title}
                          {isActive && <ChevronRightIcon />}
                        </MenuItem>
                      </div>
                      <Switch
                        size="sm"
                        aria-label={pkg.manifest.title}
                        checked={!!isActive}
                        disabled={busy}
                        onCheckedChange={(next) => {
                          if (next && !status?.trusted) requestTrust(pkg);
                          else void activate(pkg, next);
                        }}
                      />
                    </div>
                  );
                })}
              </MenuGroup>
              {!!list.data?.packages.length && <MenuSeparator />}
              <MenuItem
                onClick={() =>
                  void navigate({ to: "/extensions", search: { environment: environmentId } })
                }
              >
                <BlocksIcon />
                {gt`Manage extensions`}
              </MenuItem>
            </MenuPopup>
          </Menu>
        </>
      )}
      {review && (
        <ExtensionTrustDialog
          pkg={review}
          environment={label}
          project={projectName}
          busy={busy}
          error={reviewError}
          close={() => setReview(null)}
          confirm={() => void activate(review, true)}
        />
      )}
      {current && (
        <ExtensionDialog
          key={current.pkg.digest}
          item={current}
          standalone={!!view}
          expand={() =>
            void navigate({
              to: "/extensions",
              search: { environment: environmentId, view: current.pkg.digest, thread: threadId },
            })
          }
          decision={decision?.digest === current.pkg.digest ? decision : null}
          onClose={() => setSelected(null)}
          invoke={(action, args) => invoke(current.pkg, action, args)}
          output={output?.digest === current.pkg.digest ? output.value : undefined}
          disable={() => void activate(current.pkg, false)}
          projectScoped={!!projectRef}
          onTerminal={() => {
            setSelected(null);
            onTerminal();
          }}
          refresh={() => void command({ op: "refresh", threadId, name: current.pkg.name })}
        />
      )}
      {reviewMessage && current && (
        <AlertDialog
          open
          onOpenChange={(value) => {
            if (!busy && !value) finishMessage(false);
          }}
        >
          <AlertDialogPopup>
            <AlertDialogHeader>
              <AlertDialogTitle>{gt`Send this message from ${{ server: current.pkg.manifest.title }}?`}</AlertDialogTitle>
              <AlertDialogDescription>
                <span className="block max-h-[50dvh] overflow-auto whitespace-pre-wrap wrap-anywhere select-text">
                  {reviewMessage.text}
                </span>
              </AlertDialogDescription>
            </AlertDialogHeader>
            {sendError && (
              <p role="alert" className="text-sm wrap-anywhere text-destructive-foreground">
                {sendError}
              </p>
            )}
            <AlertDialogFooter>
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => finishMessage(false)}
              >{gt`Cancel`}</Button>
              <Button disabled={busy} onClick={() => void sendMessage()}>
                {busy ? gt`Sending…` : gt`Send message`}
              </Button>
            </AlertDialogFooter>
          </AlertDialogPopup>
        </AlertDialog>
      )}
      {approval && pending && (
        <AlertDialog
          key={pending.token}
          open
          onOpenChange={(value) => {
            if (!busy && !value) void approve(approval, pending.token, false);
          }}
        >
          <AlertDialogPopup>
            <AlertDialogHeader>
              <AlertDialogTitle>
                <ShieldAlertIcon className="mb-2 size-5 text-warning" />
                {gt`Approve ${{ name: approval.pkg.manifest.title }} action?`}
              </AlertDialogTitle>
              <AlertDialogDescription>
                <span className="block font-medium">
                  {label} · {pending.action}
                </span>
                <span className="block whitespace-pre-wrap">{pending.confirmation}</span>
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogClose
                render={<Button variant="outline" disabled={busy} />}
              >{gt`Decline`}</AlertDialogClose>
              <Button
                disabled={busy}
                onClick={() => void approve(approval, pending.token, true)}
              >{gt`Approve once`}</Button>
            </AlertDialogFooter>
          </AlertDialogPopup>
        </AlertDialog>
      )}
    </div>
  );
}

function ExtensionDialog({
  item: { pkg, status },
  standalone,
  expand,
  decision,
  onClose,
  onTerminal,
  output,
  invoke,
  disable,
  projectScoped,
  refresh,
}: {
  item: Active;
  standalone: boolean;
  expand: () => void;
  decision: { action: string; result: unknown; error?: string } | null;
  onClose: () => void;
  onTerminal: () => void;
  output: unknown;
  invoke: (
    action: ExtensionAction,
    args: Record<string, unknown>,
  ) => Promise<ExtensionActionReply | null>;
  disable: () => void;
  projectScoped: boolean;
  refresh: () => void;
}) {
  const gt = useGT();

  const { copyToClipboard, isCopied } = useCopyToClipboard<void>();
  const data = output && typeof output === "object" ? output : null;
  const terminal =
    data && "terminal" in data && typeof data.terminal === "string" ? data.terminal : null;
  const href =
    data && "openUrl" in data && typeof data.openUrl === "string" ? URL.parse(data.openUrl) : null;
  const url = href && href.protocol === "https:" && !href.username && !href.password ? href : null;
  const theme = useHtmlRenderTheme();
  const html = pkg.manifest.contributes.includes("views") ? status.html : undefined;
  const view = html ? extensionViewDocument(html, theme) : null;
  const steps = status.steps ?? [];
  const { chips } = extensionSteps(steps);
  const heading = (
    <span className="flex items-center gap-2 pe-6">
      {pkg.manifest.title}
      {status.busy ? <Spinner /> : null}
      {chips && <StepChips steps={steps} />}
    </span>
  );
  const content = (
    <>
      {" "}
      {status.error && (
        <p role="alert" className="text-sm wrap-anywhere text-destructive-foreground">
          {status.error}
        </p>
      )}
      {terminal && (
        <div className="space-y-2 rounded-lg border p-3">
          <pre className="select-text overflow-auto text-sm whitespace-pre-wrap wrap-anywhere">
            {terminal}
          </pre>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => copyToClipboard(terminal, undefined)}
            >
              {isCopied ? <CheckIcon /> : <CopyIcon />}
              {gt`Copy command`}
            </Button>
            <Button variant="outline" size="sm" onClick={onTerminal}>
              <TerminalIcon />
              {standalone ? gt`Back` : gt`Open terminal`}
            </Button>
          </div>
        </div>
      )}
      {url && (
        <Button
          variant="outline"
          size="sm"
          title={url.href}
          onClick={() => void ensureLocalApi().shell.openExternal(url.href)}
        >
          <ArrowUpRightIcon />
          {gt`Open ${{ host: url.host }}`}
        </Button>
      )}
      {view ? (
        <ExtensionView key={view} view={view} pkg={pkg} invoke={invoke} decision={decision} />
      ) : (
        <>
          <p className="text-sm whitespace-pre-wrap wrap-anywhere">
            {status.detail ?? status.title}
          </p>
          {!chips && <StepList steps={steps} />}
          <div className="flex flex-wrap gap-2">
            {pkg.manifest.actions.map((action) => (
              <Button
                variant="outline"
                key={action.id}
                disabled={status.busy}
                onClick={() => void invoke(action, {})}
              >
                {action.title}
              </Button>
            ))}
          </div>
          {output !== undefined && !terminal && !url && (
            <pre className="max-h-64 overflow-auto rounded-lg bg-muted p-3 text-xs select-text">
              {typeof output === "string" ? output : JSON.stringify(output, null, 2)}
            </pre>
          )}
        </>
      )}
      {!!status.progress.length && (
        <details>
          <summary className="cursor-pointer text-sm">{gt`Activity log`}</summary>
          <pre className="mt-2 max-h-52 overflow-auto rounded-lg bg-muted p-3 text-xs whitespace-pre-wrap wrap-anywhere select-text">
            {status.progress.join("\n")}
          </pre>
        </details>
      )}
    </>
  );
  const actions = (
    <>
      <Button size="sm" variant="ghost-destructive" onClick={disable}>
        {projectScoped ? gt`Disable in this project` : gt`Disable in this chat`}
      </Button>
      <Button size="sm" variant="outline" disabled={status.busy} onClick={refresh}>
        <RefreshCwIcon />
        {gt`Refresh`}
      </Button>
      {html && !standalone && (
        <Button size="sm" variant="outline" onClick={expand}>
          {gt`Expand view`}
        </Button>
      )}
    </>
  );
  if (standalone)
    return (
      <section className="flex min-w-0 flex-col gap-4">
        <h2 className="text-lg font-semibold">{heading}</h2>
        {content}
        <div className="flex flex-wrap justify-end gap-2">{actions}</div>
      </section>
    );
  return (
    <Dialog
      open
      onOpenChange={(value) => {
        if (!value) onClose();
      }}
    >
      <DialogPopup variant="panel" className="max-w-2xl">
        <DialogHeader>
          <DialogTitle size="sm">{heading}</DialogTitle>
        </DialogHeader>
        <DialogPanel>{content}</DialogPanel>
        <DialogFooter>{actions}</DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
