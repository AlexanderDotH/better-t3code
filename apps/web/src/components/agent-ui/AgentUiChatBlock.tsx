import type { ParseResult } from "@openuidev/react-lang";
import { AGENT_APP_FENCE_LANGUAGE, parseAgentAppBlock } from "@t3tools/shared/agentUi";
import { useGT } from "gt-react";
import { Code2Icon, EyeIcon, Maximize2Icon, PanelsTopLeftIcon, XIcon } from "lucide-react";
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
import { AgentAppViewport } from "./AgentAppViewport";
import { AgentAppPlaceholder } from "./AgentAppPlaceholder";
import { Spinner } from "../ui/spinner";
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

// The box is in the top layer exactly while the overlay header is mounted.
function attachOverlayChrome(chrome: HTMLDivElement) {
  const box = chrome.parentElement;
  if (!overlaySupported || box === null) return;
  if (!box.matches(":popover-open")) box.showPopover();
  return () => {
    if (box.matches(":popover-open")) box.hidePopover();
  };
}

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
  const viewToggle =
    isApp || isStreaming || broken ? null : (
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
    !attached && app && SaveSlot && !isStreaming
      ? createElement(SaveSlot, { block: app, messageId, placement: "toolbar" })
      : null;
  // Escape closes the popover without React.
  const onBoxToggle = (event: ToggleEvent<HTMLDivElement>) => {
    if (event.newState === "closed") setExpandedHeight(null);
  };

  if (broken && isApp) return <AgentAppPlaceholder failed />;
  if (!isApp && ((showSource && !expanded) || broken)) {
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

  const title = app?.name || (isApp ? gt({ context: "one saved agent app" })`App` : gt`Agent UI`);
  const expand = () => setExpandedHeight(boxRef.current?.offsetHeight ?? 0);
  const view = (
    <RememberedAgentUiView
      stateKey={stateKey}
      animated={watchedStreaming}
      document={document}
      streaming={isStreaming}
      onContinue={
        host?.send && !attached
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
  );
  const panel = (
    <div style={expanded && overlaySupported ? { height: expandedHeight } : undefined}>
      <div
        ref={boxRef}
        // The top layer escapes timeline containment and keeps this subtree, and its state, mounted.
        {...(overlaySupported && expanded
          ? { popover: "auto" as const, onToggle: onBoxToggle }
          : {})}
        data-agent-ui-overlay={expanded ? "" : undefined}
        aria-label={expanded ? title : undefined}
        className={cn(
          expanded
            ? overlaySupported
              ? "fixed inset-0 m-0 flex h-dvh max-h-none w-dvw max-w-none flex-col border-0 bg-background p-0 text-foreground"
              : "flex w-full flex-col"
            : "block! static! m-0 h-auto! w-full! max-w-none overflow-visible border-0 bg-transparent p-0 text-inherit",
        )}
        // Keep the header clear of the native window controls.
        style={expanded ? { paddingTop: nativeTitlebarHeight } : undefined}
      >
        {isApp ? (
          <div
            ref={expanded ? attachOverlayChrome : undefined}
            className="flex items-center gap-3 border-b border-border/70 px-3.5 py-3"
          >
            <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <PanelsTopLeftIcon aria-hidden className="size-5" />
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="truncate text-sm font-medium text-foreground">{title}</span>
              {isStreaming ? (
                <span
                  role="status"
                  className="flex items-center gap-1.5 text-xs text-muted-foreground"
                >
                  <Spinner size="xs" aria-hidden />
                  {gt`Building app…`}
                </span>
              ) : app?.description ? (
                <span className="line-clamp-1 text-xs text-muted-foreground">
                  {app.description}
                </span>
              ) : null}
            </div>
            {openSlot}
            <Button
              type="button"
              size="xs"
              variant={expanded ? "ghost" : "outline"}
              aria-expanded={expanded}
              onClick={expanded ? () => setExpandedHeight(null) : expand}
            >
              {expanded ? (
                <>
                  <XIcon />
                  {gt`Close`}
                </>
              ) : (
                <>
                  <Maximize2Icon />
                  {expandLabel}
                </>
              )}
            </Button>
          </div>
        ) : expanded ? (
          <div
            ref={attachOverlayChrome}
            className="flex h-11 shrink-0 items-center gap-2 border-border border-b px-4"
          >
            <span className="min-w-0 flex-1 truncate font-medium text-sm">{title}</span>
            {!isStreaming && (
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
            )}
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
        <div className={cn("scrollbar-gutter-both", expanded && "min-h-0 flex-1 overflow-y-auto")}>
          {expanded && showSource ? (
            <div className="mx-auto max-w-5xl px-6 py-5">{children}</div>
          ) : null}
          <div
            hidden={expanded && showSource}
            className={cn(
              "flex flex-col",
              !isApp && "gap-3 py-1",
              expanded && "mx-auto w-full max-w-5xl px-6 py-5",
            )}
            data-agent-ui=""
          >
            {isApp ? (
              <AgentAppViewport expanded={expanded} streaming={isStreaming} onExpand={expand}>
                {isStreaming && !parsed?.hasRoot ? (
                  <div className="space-y-3" aria-hidden>
                    <div className="h-4 w-2/5 rounded bg-muted" />
                    <div className="h-12 rounded-lg bg-muted/50" />
                  </div>
                ) : null}
                {document.trim() ? view : null}
              </AgentAppViewport>
            ) : (
              view
            )}
            {!attached && app && SaveSlot && !isStreaming
              ? createElement(SaveSlot, { block: app, messageId, placement: "footer" })
              : null}
          </div>
        </div>
      </div>
    </div>
  );
  if (isApp) {
    return (
      <section
        data-agent-app-attachment=""
        aria-label={title}
        className="my-3 w-full max-w-xl overflow-hidden rounded-2xl border border-border/80 bg-card/70 text-start text-card-foreground shadow-sm"
      >
        {panel}
      </section>
    );
  }
  return (
    <MarkdownCodeBlock
      code={code}
      language={language}
      fenceTitle={null}
      theme={theme}
      isStreaming={isStreaming}
      viewToggle={
        <>
          {expandButton}
          {viewToggle}
        </>
      }
      diagram
    >
      {panel}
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
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- rearm on remount after existing components have rendered
  useEffect(() => {
    if (!animated) return;
    if (!props.streaming) {
      agentUiAppearance.disarm(stateKey);
      return;
    }
    agentUiAppearance.arm(stateKey);
    return () => agentUiAppearance.disarm(stateKey);
  }, [animated, stateKey, props.streaming]);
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
