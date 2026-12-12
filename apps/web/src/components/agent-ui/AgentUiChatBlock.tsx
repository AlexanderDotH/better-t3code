import type { ParseResult } from "@openuidev/react-lang";
import { AGENT_APP_FENCE_LANGUAGE, parseAgentAppBlock } from "@t3tools/shared/agentUi";
import { useGT } from "gt-react";
import { Code2Icon, EyeIcon, Maximize2Icon, XIcon } from "lucide-react";
import {
  createElement,
  use,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type ToggleEvent,
} from "react";

import { useNativeTitlebarHeight } from "~/lib/windowControlsOverlay";
import { cn } from "~/lib/utils";
import { AgentAppPreviewCard } from "../agent-apps/AgentAppPreviewCard";
import { MarkdownCodeBlock } from "../chat/MarkdownCodeBlock";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { toastManager } from "../ui/toast";
import { AgentUiView, type AgentUiViewProps } from "./AgentUiView";
import { AgentUiAppearanceContext, agentUiAppearance } from "./library";
import {
  AgentAppAttachedContext,
  AgentAppSaveSlotContext,
  AgentUiChatHostContext,
  agentUiStateStore,
} from "./context";

const overlaySupported = typeof HTMLElement !== "undefined" && "popover" in HTMLElement.prototype;

export interface AgentUiChatBlockProps {
  readonly code: string;
  readonly language: string;
  readonly isStreaming: boolean;
  readonly theme: "light" | "dark";
  /** Identifies this block across row remounts: message and fence position. */
  readonly stateKey: string;
  readonly messageId: string | null;
  readonly onOpenUrl: (url: string) => void;
  /** The highlighted source, shown on "Show source" and when the document cannot render. */
  readonly children: ReactNode;
}

export function AgentUiChatBlock({
  code,
  language,
  isStreaming,
  theme,
  stateKey,
  messageId,
  onOpenUrl,
  children,
}: AgentUiChatBlockProps) {
  const gt = useGT();
  const host = use(AgentUiChatHostContext);
  const SaveSlot = use(AgentAppSaveSlotContext);
  const attached = use(AgentAppAttachedContext);
  const [showSource, setShowSource] = useState(false);
  const nativeTitlebarHeight = useNativeTitlebarHeight();
  const boxRef = useRef<HTMLDivElement>(null);
  // The inline height while expanded, so the timeline keeps its place under the overlay.
  const [expandedHeight, setExpandedHeight] = useState<number | null>(null);
  const expanded = expandedHeight !== null;
  // Only a block this view saw streaming builds itself up; history and reopened threads appear at once.
  const [watchedStreaming] = useState(isStreaming);
  const [parsed, setParsed] = useState<{ code: string; hasRoot: boolean } | null>(null);
  const isApp = language === AGENT_APP_FENCE_LANGUAGE;
  const app = isApp ? parseAgentAppBlock(code) : null;
  const document = isApp ? (app?.document ?? "") : code;
  const broken =
    !isStreaming &&
    ((isApp && app === null) ||
      document.trim() === "" ||
      (parsed?.code === document && !parsed.hasRoot));
  const label = showSource ? gt`Show UI` : gt`Show source`;
  const viewToggle = broken ? null : (
    <SharedTooltipTrigger
      label={label}
      render={
        <Button
          type="button"
          variant="ghost-muted"
          size="icon-xs"
          onClick={() => setShowSource(!showSource)}
          aria-label={label}
          aria-pressed={showSource}
        />
      }
    >
      {showSource ? <EyeIcon className="size-3" /> : <Code2Icon className="size-3" />}
    </SharedTooltipTrigger>
  );

  const expandLabel = gt`Expand`;
  const expandButton =
    broken || !overlaySupported ? null : (
      <SharedTooltipTrigger
        label={expandLabel}
        render={
          <Button
            type="button"
            variant="ghost-muted"
            size="icon-xs"
            onClick={() => {
              setShowSource(false);
              setExpandedHeight(boxRef.current?.offsetHeight ?? 0);
            }}
            aria-label={expandLabel}
          />
        }
      >
        <Maximize2Icon className="size-3" />
      </SharedTooltipTrigger>
    );
  const openSlot =
    app && SaveSlot && !isStreaming
      ? createElement(SaveSlot, { block: app, messageId, placement: "toolbar" })
      : null;
  // The box is in the top layer exactly while the overlay header is mounted.
  const attachOverlayChrome = (chrome: HTMLDivElement) => {
    const box = chrome.parentElement;
    if (box === null) return;
    if (!box.matches(":popover-open")) box.showPopover();
    return () => {
      if (box.matches(":popover-open")) box.hidePopover();
    };
  };
  // Escape closes the popover without React.
  const onBoxToggle = (event: ToggleEvent<HTMLDivElement>) => {
    if (event.newState === "closed") setExpandedHeight(null);
  };

  if ((showSource && !expanded) || broken) {
    return (
      <MarkdownCodeBlock
        code={code}
        language={language}
        fenceTitle={app?.name || null}
        theme={theme}
        isStreaming={isStreaming}
        viewToggle={viewToggle}
      >
        {broken ? (
          <p className="px-3 pt-1 text-muted-foreground text-xs">{gt`This UI could not be shown.`}</p>
        ) : null}
        {children}
      </MarkdownCodeBlock>
    );
  }

  if (attached && app) {
    return (
      <div className="my-[0.65rem]">
        <AgentAppPreviewCard app={app} action={viewToggle} />
      </div>
    );
  }

  const title = app?.name || gt`Agent UI`;
  return (
    <MarkdownCodeBlock
      code={code}
      language={language}
      fenceTitle={null}
      theme={theme}
      isStreaming={isStreaming}
      viewToggle={
        <>
          {openSlot}
          {expandButton}
          {viewToggle}
        </>
      }
      diagram
    >
      <div style={expanded ? { height: expandedHeight } : undefined}>
        <div
          ref={boxRef}
          // The top layer escapes timeline containment and keeps this subtree, and its state, mounted.
          {...(overlaySupported ? { popover: "auto" as const, onToggle: onBoxToggle } : {})}
          data-agent-ui-overlay={expanded ? "" : undefined}
          aria-label={expanded ? title : undefined}
          className={cn(
            expanded
              ? "fixed inset-0 m-0 flex h-dvh max-h-none w-dvw max-w-none flex-col border-0 bg-background p-0 text-foreground"
              : "block! static! m-0 h-auto! w-full! max-w-none overflow-visible border-0 bg-transparent p-0 text-inherit",
          )}
          // Keep the header clear of the native window controls.
          style={expanded ? { paddingTop: nativeTitlebarHeight } : undefined}
        >
          {expanded ? (
            <div
              ref={attachOverlayChrome}
              className="flex h-11 shrink-0 items-center gap-2 border-border border-b px-4"
            >
              <span className="min-w-0 flex-1 truncate font-medium text-sm">{title}</span>
              {openSlot}
              <Button
                type="button"
                variant="ghost-muted"
                size="xs"
                aria-pressed={showSource}
                onClick={() => setShowSource(!showSource)}
              >
                {showSource ? <EyeIcon /> : <Code2Icon />}
                {label}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={gt`Close`}
                onClick={() => setExpandedHeight(null)}
              >
                <XIcon />
              </Button>
            </div>
          ) : null}
          <div
            className={cn("scrollbar-gutter-both", expanded && "min-h-0 flex-1 overflow-y-auto")}
          >
            {expanded && showSource ? (
              <div className="mx-auto max-w-5xl px-6 py-5">{children}</div>
            ) : null}
            <div
              hidden={expanded && showSource}
              className={cn(
                "flex flex-col gap-3 py-1",
                expanded && "mx-auto w-full max-w-5xl px-6 py-5",
              )}
              data-agent-ui=""
            >
              {app && app.name && !expanded ? (
                <header className="flex flex-col gap-0.5">
                  <span className="font-semibold text-sm">{app.name}</span>
                  {app.description ? (
                    <span className="text-muted-foreground text-xs">{app.description}</span>
                  ) : null}
                </header>
              ) : null}
              <RememberedAgentUiView
                stateKey={stateKey}
                animated={watchedStreaming}
                document={document}
                streaming={isStreaming}
                onContinue={
                  host?.send
                    ? (message) =>
                        void host.send?.(message).catch(() =>
                          toastManager.add({
                            type: "error",
                            title: gt`Could not send the message.`,
                          }),
                        )
                    : undefined
                }
                continueDisabledReason={host?.disabledReason ?? null}
                onOpenUrl={onOpenUrl}
                onParseResult={(result: ParseResult | null) =>
                  setParsed({ code: document, hasRoot: result?.root != null })
                }
              />
              {app && SaveSlot && !isStreaming
                ? createElement(SaveSlot, { block: app, messageId, placement: "footer" })
                : null}
            </div>
          </div>
        </div>
      </div>
    </MarkdownCodeBlock>
  );
}

/** Restores the values remembered for `stateKey` each time the view mounts. */
function RememberedAgentUiView({
  stateKey,
  animated,
  ...props
}: Omit<AgentUiViewProps, "initialState" | "onStateUpdate"> & {
  readonly stateKey: string;
  readonly animated: boolean;
}) {
  const [initialState] = useState(() => agentUiStateStore.read(stateKey));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- arms the block's appearance registry only after the first commit, so elements already present never animate
  useEffect(() => {
    if (!animated) return;
    agentUiAppearance.arm(stateKey);
    return () => agentUiAppearance.disarm(stateKey);
  }, [animated, stateKey]);
  return (
    <AgentUiAppearanceContext value={animated ? stateKey : null}>
      <AgentUiView
        {...props}
        initialState={initialState}
        onStateUpdate={(state) => agentUiStateStore.write(stateKey, state)}
      />
    </AgentUiAppearanceContext>
  );
}
