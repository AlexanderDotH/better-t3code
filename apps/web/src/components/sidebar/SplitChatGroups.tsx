import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  isListedThreadLineage,
  type ScopedProjectRef,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { UnlinkIcon } from "lucide-react";
import { useEffect } from "react";

import { useStableCallback } from "~/hooks/useStableCallback";
import { useThreadRouteRef } from "~/hooks/useThreadRouteTarget";
import { cn } from "~/lib/utils";
import { type SplitGroup, type SplitSide, useSplitChat, useSplitStore } from "~/splitChat";
import { readThreadShell, useProject } from "~/state/entities";
import { useThreadSelectionStore } from "~/threadSelectionStore";
import { useSplitMember } from "~/useSplitMember";
import { ProjectFavicon } from "../ProjectFavicon";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Button } from "../ui/button";
import { StaticSectionHeader } from "../ui/collapsible-section-header";
import { SidebarGroup, SidebarMenu, SidebarMenuItem, useSidebarMobile } from "../ui/sidebar";
import type { useActiveRowReveal } from "./routeReveal";

export function useSplitThreadMenu() {
  const gt = useGT();
  const current = useThreadRouteRef();
  const { pair, group } = useSplitChat();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const readSplitMenu = useStableCallback((ref: ScopedThreadRef) => {
    const shell = current && readThreadShell(current);
    return {
      items:
        shell &&
        isListedThreadLineage(shell.lineage) &&
        !shell.archivedAt &&
        !shell.deletedAt &&
        scopedThreadKey(current) !== scopedThreadKey(ref)
          ? [
              { id: "split-left" as const, label: gt`Open on left` },
              { id: "split-right" as const, label: gt`Open on right` },
            ]
          : [],
      run: (id: "split-left" | "split-right") => {
        if (isMobile) setOpenMobile(false);
        pair(ref, id === "split-left" ? "left" : "right");
      },
    };
  });
  return { readSplitMenu, splitId: group?.id };
}

interface SplitChatGroupsProps {
  readonly classic?: boolean;
  readonly scope?: ReadonlySet<string> | null;
  readonly reveal: ReturnType<typeof useActiveRowReveal>;
}

export function SplitChatGroups({ classic = false, scope = null, reveal }: SplitChatGroupsProps) {
  const gt = useGT();
  const groups = useSplitStore((state) => state.groups);
  const split = useSplitChat();
  if (groups.length === 0) return null;
  return (
    <SidebarGroup className="has-[ul:empty]:hidden [[data-sidebar-apps]~&]:mt-2">
      <StaticSectionHeader>{gt`Tab groups`}</StaticSectionHeader>
      <SidebarMenu>
        {groups.map((group) => (
          <GroupRow
            key={group.id}
            classic={classic}
            group={group}
            scope={scope}
            reveal={reveal}
            split={split}
          />
        ))}
      </SidebarMenu>
    </SidebarGroup>
  );
}

function GroupRow({
  classic,
  group,
  scope,
  reveal,
  split,
}: {
  readonly classic: boolean;
  readonly group: SplitGroup;
  readonly scope: ReadonlySet<string> | null;
  readonly reveal: ReturnType<typeof useActiveRowReveal>;
  readonly split: ReturnType<typeof useSplitChat>;
}) {
  const left = useSplitMember(group.left);
  const right = useSplitMember(group.right);
  const gt = useGT();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const archived = left.archived ? group.left : right.archived ? group.right : null;
  const missing = useStableCallback(split.missing);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reconcile local pairs with confirmed archives from other clients
  useEffect(() => {
    if (archived) missing(archived);
  }, [archived, missing]);
  if (archived || left.hidden || right.hidden) return null;
  if (
    scope &&
    ![left, right].some(
      ({ projectRef }) =>
        projectRef && scope.has(`${projectRef.environmentId}:${projectRef.projectId}`),
    )
  )
    return null;

  const active = split.group?.id === group.id;
  const showMachine = group.left.environmentId !== group.right.environmentId;
  const sameProject =
    !showMachine &&
    left.projectRef !== null &&
    left.projectRef.projectId === right.projectRef?.projectId;
  const connectorColor = active
    ? "border-info-foreground/45"
    : "border-sidebar-muted-foreground/30";
  const dissolve = gt`Dissolve group`;
  return (
    <SidebarMenuItem
      className="mb-1 last:mb-0"
      data-testid="split-chat-group"
      ref={(node) => (active && node ? reveal(node, `split:${group.id}`) : undefined)}
    >
      <div className="absolute top-1 right-0.5 z-10 opacity-0 group-hover/menu-item:opacity-100 group-has-focus-visible/menu-item:opacity-100 any-pointer-coarse:opacity-100">
        <SharedTooltipTrigger
          label={dissolve}
          render={
            <Button
              size="icon-xs"
              variant="ghost-muted"
              aria-label={dissolve}
              onClick={() => split.dissolve(group)}
            >
              <UnlinkIcon />
            </Button>
          }
        />
      </div>
      {sameProject && (
        <div className="flex min-h-8 items-center pl-2 pr-8">
          <ProjectLabel projectRef={left.projectRef} label={left.project} />
        </div>
      )}
      {(["left", "right"] as const).map((side) => {
        const member = side === "left" ? left : right;
        const selected = active && split.activeSide === side;
        const project = [member.project, showMachine && member.machine].filter(Boolean).join(" · ");
        const label = [member.title, project].filter(Boolean).join(" · ");
        return (
          <div className="relative min-w-0 py-px pl-6" key={side}>
            <span
              aria-hidden
              className={cn(
                "pointer-events-none absolute left-4 w-2 border-l",
                connectorColor,
                side === "right"
                  ? "top-0 h-1/2 rounded-bl-md border-b"
                  : sameProject
                    ? "inset-y-0"
                    : "top-1/2 bottom-0 rounded-tl-md border-t",
              )}
            />
            {sameProject && side === "left" && (
              <span
                aria-hidden
                className={cn("absolute left-4 top-1/2 w-2 border-t", connectorColor)}
              />
            )}
            <SharedTooltipTrigger
              label={label}
              render={
                <button
                  type="button"
                  data-split-side={side}
                  aria-label={label}
                  aria-current={selected ? "page" : undefined}
                  className={cn(
                    "block w-full min-w-0 cursor-pointer select-none rounded-md px-2 text-left text-sm outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                    classic ? "min-h-8 py-1.5" : "min-h-9 py-(--sidebar-content-inset)",
                    classic && selected && "font-medium",
                    selected
                      ? "bg-sidebar-row-active text-sidebar-foreground light:ring-1 light:ring-inset light:ring-sidebar-border/70"
                      : "text-sidebar-foreground/80 hover:bg-sidebar-row-hover hover:text-sidebar-foreground",
                  )}
                  onClick={() => {
                    useThreadSelectionStore.getState().clearSelection();
                    if (isMobile) setOpenMobile(false);
                    split.open(group, side);
                  }}
                >
                  {!sameProject && (
                    <span className="flex min-h-6 items-center pr-6">
                      <ProjectLabel projectRef={member.projectRef} label={project} />
                    </span>
                  )}
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span className="line-clamp-2 min-w-0 flex-1 wrap-anywhere" dir="auto">
                      {member.title}
                    </span>
                    <PaneIcon side={side} selected={selected} />
                  </span>
                </button>
              }
            />
          </div>
        );
      })}
    </SidebarMenuItem>
  );
}

function ProjectLabel({
  projectRef,
  label,
}: {
  projectRef: ScopedProjectRef | null;
  label: string;
}) {
  const project = useProject(projectRef);
  return (
    <span className="flex min-w-0 items-center gap-2 text-sm font-medium text-sidebar-foreground/80">
      {project && <ProjectFavicon project={project} className="size-4 shrink-0" />}
      <span className="truncate" dir="auto">
        {label}
      </span>
    </span>
  );
}

function PaneIcon({ side, selected }: { side: SplitSide; selected: boolean }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 16 16"
      className={cn(
        "size-4 shrink-0",
        selected ? "text-info-foreground" : "text-sidebar-muted-foreground/75",
      )}
    >
      <rect
        x="0.75"
        y="1.75"
        width="14.5"
        height="12.5"
        rx="3"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.25"
      />
      <rect
        x={side === "left" ? 2.75 : 8.5}
        y="3.75"
        width="4.75"
        height="8.5"
        rx="1.25"
        fill="currentColor"
      />
    </svg>
  );
}
