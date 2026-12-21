import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { useGT } from "gt-react";
import { GripVerticalIcon, XIcon } from "lucide-react";
import { useLayoutEffect, useState, type ReactNode } from "react";

import {
  ComposerHandleContext,
  type ComposerHandleRef,
  useComposerHandleContext,
} from "~/composerHandleContext";
import { useResizeDrag } from "~/hooks/useResizeDrag";
import { observeResize } from "~/lib/observeResize";
import { selectThreadRightPanelState, useRightPanelStore } from "~/rightPanelStore";
import { cn } from "~/lib/utils";
import { type SplitGroup, type SplitSide, type useSplitChat, useSplitStore } from "~/splitChat";
import { useSplitMember } from "~/useSplitMember";
import { COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS } from "~/workspaceTitlebar";
import { THREAD_MAIN_CONTENT_MIN_WIDTH } from "../threadSidebarWidth";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { BackgroundThreadContext, HiddenThreadContext } from "./backgroundThread";
import { startSplitTabDrag } from "./SplitDropTargets";
import { ChatHeaderTabContext } from "./ChatHeader";
import { SplitPaneContext } from "./splitPane";

type SplitChat = ReturnType<typeof useSplitChat>;
const SIDES = ["left", "right"] as const;
const MIN_WIDTH = THREAD_MAIN_CONTENT_MIN_WIDTH;
const DIVIDER = 1;

// The editor replaces its imperative handle as its state changes, even when the pane does
// not render. Forward each new handle to the palette for as long as this pane owns focus.
function createPaneComposer() {
  let handle: ComposerHandleRef["current"] = null;
  let palette: ComposerHandleRef | null = null;
  return {
    get current() {
      return handle;
    },
    set current(next: ComposerHandleRef["current"]) {
      handle = next;
      if (palette) palette.current = next;
    },
    connect(target: ComposerHandleRef) {
      palette = target;
      target.current = handle;
      return () => {
        if (target.current === handle) target.current = null;
        palette = null;
      };
    },
  };
}

interface TabProps {
  side: SplitSide;
  group: SplitGroup;
  chat: SplitChat;
  member: ReturnType<typeof useSplitMember>;
}

function TabGrip({ side, group, chat, member, compact }: TabProps & { compact?: boolean }) {
  const gt = useGT();
  const showMachine = group.left.environmentId !== group.right.environmentId;
  const label = [member.title, member.project, showMachine && member.machine]
    .filter(Boolean)
    .join(" · ");
  return (
    <SharedTooltipTrigger
      label={gt`Drag to remove from tab group`}
      render={
        <button
          type="button"
          data-split-tab={side}
          data-split-title={member.title}
          aria-pressed={chat.activeSide === side}
          aria-label={label}
          className={cn(
            "flex min-w-0 cursor-grab touch-none items-center gap-2 rounded-sm px-1 py-1 text-xs select-none hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring active:cursor-grabbing [-webkit-app-region:no-drag]",
            compact && "max-w-32 shrink-0 text-muted-foreground",
          )}
          onPointerDown={(event) => startSplitTabDrag(event, group, side, chat.dissolve)}
          onClick={() => chat.focus(side)}
        />
      }
    >
      <GripVerticalIcon aria-hidden className="size-3.5 shrink-0 opacity-60" />
      {!compact && (
        <>
          <span className="min-w-0 truncate font-medium" dir="auto">
            {member.title}
          </span>
          <span className="max-w-[40%] truncate text-muted-foreground" dir="auto">
            {member.project}
          </span>
        </>
      )}
      {showMachine && (
        <span className="truncate text-muted-foreground" dir="auto">
          {member.machine}
        </span>
      )}
    </SharedTooltipTrigger>
  );
}

function TabClose({ side, group, chat, member }: TabProps) {
  const gt = useGT();
  return (
    <div className="shrink-0 [-webkit-app-region:no-drag]">
      <Button
        variant="ghost-muted"
        size="icon-xs"
        data-split-close={side}
        aria-label={gt`Close ${{ title: member.title }}`}
        onClick={() => chat.dissolve(group, side === "left" ? "right" : "left")}
      >
        <XIcon />
      </Button>
    </div>
  );
}

function TabRow(props: TabProps) {
  return (
    <div
      className={cn(
        "drag-region row-start-1 flex min-w-0 shrink-0 items-center justify-between gap-1 border-b bg-muted/30 px-2 py-1.5",
        props.side === "left"
          ? cn("col-start-1", COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS)
          : "col-start-3 wco:pr-(--workspace-native-controls-inset)",
        props.chat.activeSide === props.side
          ? "border-primary/70 bg-background text-foreground"
          : "border-border text-muted-foreground",
      )}
    >
      <TabGrip {...props} />
      <TabClose {...props} />
    </div>
  );
}

function SplitPane({
  side,
  group,
  chat,
  member,
  split,
  active,
  visible,
  width,
  children,
}: TabProps & {
  split: boolean;
  active: boolean;
  visible: boolean;
  width: number;
  children: ReactNode;
}) {
  const palette = useComposerHandleContext();
  const maximized = useRightPanelStore((state) => {
    const panel = selectThreadRightPanelState(state.byThreadKey, group[side]);
    return panel.isOpen && panel.maximized === true;
  });
  const integrated =
    split && !maximized && !!member.projectRef && !member.hidden && !member.archived;
  const tab = { side, group, chat, member };
  const [composer] = useState(createPaneComposer);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- route the palette's imperative editor actions to the focused pane
  useLayoutEffect(
    () => (active && palette ? composer.connect(palette) : undefined),
    [active, composer, palette],
  );
  const activate = (event: React.SyntheticEvent) => {
    if (
      !visible ||
      active ||
      (event.target instanceof Element &&
        event.target.closest("[data-split-close], [data-split-tab]"))
    )
      return;
    chat.focus(side);
  };
  return (
    <div
      data-split-pane={side}
      data-active={active}
      aria-hidden={!visible}
      inert={!visible}
      className={cn(
        "relative row-start-2 flex min-h-0 min-w-0 flex-col overflow-hidden [contain:layout]",
        (!integrated || side === "left") &&
          "[--workspace-controls-top:0px] [--workspace-controls-right:0.75rem] [--workspace-native-controls-inset:0px]",
        integrated &&
          side === "left" &&
          "[[data-sidebar-state=collapsed]_&_[data-chat-header]]:pl-(--workspace-titlebar-content-left)",
        integrated &&
          "after:pointer-events-none after:absolute after:inset-x-0 after:top-[calc(var(--workspace-topbar-height)-1px)] after:z-40 after:h-px after:bg-border data-[active=true]:after:bg-primary/70",
        side === "left" ? "col-start-1" : "col-start-3",
        !visible && "invisible pointer-events-none",
      )}
      onPointerDownCapture={activate}
      onFocusCapture={activate}
    >
      {split && !integrated ? <TabRow {...tab} /> : null}
      <SplitPaneContext value={{ active, visible, width, threadRef: group[side] }}>
        <ComposerHandleContext value={composer}>
          <BackgroundThreadContext value={!active}>
            <HiddenThreadContext value={!visible}>
              <ChatHeaderTabContext
                value={
                  integrated
                    ? { grip: <TabGrip {...tab} compact />, close: <TabClose {...tab} /> }
                    : null
                }
              >
                {children}
              </ChatHeaderTabContext>
            </HiddenThreadContext>
          </BackgroundThreadContext>
        </ComposerHandleContext>
      </SplitPaneContext>
    </div>
  );
}

function SplitDivider({
  group,
  available,
  leftWidth,
}: {
  group: SplitGroup;
  available: number;
  leftWidth: number;
}) {
  const gt = useGT();
  const max = available - MIN_WIDTH;
  const commit = (width: number) =>
    useSplitStore
      .getState()
      .resize(group.id, Math.min(max, Math.max(MIN_WIDTH, width)) / available);
  const drag = useResizeDrag<HTMLDivElement>((event) => {
    const grid = event.currentTarget.parentElement;
    if (!grid) return null;
    return {
      width: leftWidth,
      edge: "right",
      bounds: { min: MIN_WIDTH, max },
      cancelOnInterrupt: true,
      resize(width) {
        grid.style.setProperty("--split-drag-width", `${width}px`);
        return width;
      },
      finish(width, moved) {
        if (moved) commit(width);
      },
      cleanup() {
        grid.style.removeProperty("--split-drag-width");
      },
    };
  });
  const { cancel, refresh: _refresh, ...handlers } = drag;
  return (
    <div
      {...handlers}
      role="separator"
      data-split-divider=""
      tabIndex={0}
      aria-orientation="vertical"
      aria-label={gt`Resize chats`}
      aria-valuenow={Math.round(leftWidth)}
      aria-valuemin={MIN_WIDTH}
      aria-valuemax={max}
      className="group relative z-40 col-start-2 row-span-2 row-start-1 -mx-1 cursor-col-resize touch-none select-none focus-visible:outline-hidden [-webkit-app-region:no-drag]"
      onDoubleClick={() => commit(available / 2)}
      onKeyDown={(event) => {
        if (event.key === "Escape") return cancel();
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        event.preventDefault();
        event.stopPropagation();
        commit(leftWidth + (event.key === "ArrowLeft" ? -32 : 32));
      }}
    >
      <div className="mx-auto h-full w-px bg-border group-hover:bg-primary/60 group-focus-visible:bg-primary group-active:bg-primary" />
    </div>
  );
}

export function SplitChatLayout({
  group,
  chat,
  background,
  renderThread,
}: {
  group: SplitGroup;
  chat: SplitChat;
  background: boolean;
  renderThread: (ref: SplitGroup[SplitSide], hidden: boolean) => ReactNode;
}) {
  const members = { left: useSplitMember(group.left), right: useSplitMember(group.right) };
  const [width, setWidth] = useState(0);
  const measure = (node: HTMLDivElement | null) => {
    if (!node) return;
    const update = () => setWidth(node.clientWidth);
    update();
    return observeResize(node, update);
  };
  const available = width - DIVIDER;
  const split = available >= MIN_WIDTH * 2;
  const leftWidth = Math.max(
    MIN_WIDTH,
    Math.min(available - MIN_WIDTH, available * group.splitRatio),
  );
  return (
    <div
      ref={measure}
      data-split-chat=""
      data-mode={split ? "split" : "tabs"}
      className={cn(
        "relative grid min-h-0 min-w-0 flex-1 grid-rows-[auto_minmax(0,1fr)]",
        !split && "[&>[data-split-pane]]:col-span-full",
      )}
      style={{
        gridTemplateColumns: split
          ? `var(--split-drag-width, ${leftWidth}px) ${DIVIDER}px minmax(0,1fr)`
          : "minmax(0,1fr) 1px minmax(0,1fr)",
      }}
    >
      {!split &&
        SIDES.map((side) => (
          <TabRow key={side} side={side} group={group} chat={chat} member={members[side]} />
        ))}
      {split ? (
        <SplitDivider
          key={`${group.id}:${available}`}
          group={group}
          available={available}
          leftWidth={leftWidth}
        />
      ) : null}
      {SIDES.map((side) => {
        const selected = chat.activeSide === side;
        const member = members[side];
        return (
          <SplitPane
            key={scopedThreadKey(group[side])}
            side={side}
            group={group}
            chat={chat}
            split={split}
            member={member}
            active={!background && selected}
            visible={!background && (split || selected)}
            width={split ? (side === "left" ? leftWidth : available - leftWidth) : width}
          >
            {renderThread(group[side], member.hidden || member.archived)}
          </SplitPane>
        );
      })}
    </div>
  );
}
