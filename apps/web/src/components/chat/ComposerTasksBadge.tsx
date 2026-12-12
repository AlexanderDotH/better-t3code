import { CheckIcon, CircleDotIcon, CircleIcon, ListTodoIcon } from "lucide-react";
import { memo, type ComponentProps, type ReactNode } from "react";

import { formatDuration } from "@t3tools/shared/orchestrationTiming";
import { cn } from "~/lib/utils";
import { useInterfaceTranslator } from "../../hooks/useInterfaceTranslator";
import { RollingNumber } from "../RollingNumber";
import { ComposerBanner } from "./ComposerBanner";
import {
  ComposerActivityIcon,
  ComposerActivityLabel,
  ComposerActivityTokenMetrics,
  composerActivityVariant,
  type ComposerActivityStatus,
} from "./ComposerActivityStatus";

export interface ComposerTasksProgress {
  readonly step: string;
  readonly completedSteps: number;
  readonly totalSteps: number;
}

export interface ComposerTaskStep {
  readonly durationMs?: number;
  readonly step: string;
  readonly status: "pending" | "inProgress" | "completed";
}

const MAX_TASK_SEGMENTS = 10;

function keyedTaskSteps(steps: readonly ComposerTaskStep[]) {
  const occurrences = new Map<string, number>();
  return steps.map((step) => {
    const occurrence = occurrences.get(step.step) ?? 0;
    occurrences.set(step.step, occurrence + 1);
    return { key: `${step.step}:${occurrence}`, step };
  });
}

function TaskSegments({
  className,
  steps,
}: {
  readonly className?: string;
  readonly steps: readonly ComposerTaskStep[];
}) {
  if (steps.length <= 1 || steps.length > MAX_TASK_SEGMENTS) return null;

  return (
    <span aria-hidden className={cn("flex w-10 shrink-0 items-center gap-0.5", className)}>
      {keyedTaskSteps(steps).map(({ key, step }) => (
        <span
          key={key}
          className={cn(
            "h-[3px] min-w-0 flex-1 rounded-full",
            step.status === "completed"
              ? "bg-success"
              : step.status === "inProgress"
                ? "bg-primary"
                : "bg-muted-foreground/25",
          )}
        />
      ))}
    </span>
  );
}

function TaskSummary({
  expanded,
  progress,
  steps,
  activityStatus,
  reasoning,
  onToggle,
}: {
  readonly expanded: boolean;
  readonly progress: ComposerTasksProgress;
  readonly steps: readonly ComposerTaskStep[];
  readonly activityStatus: ComposerActivityStatus | undefined;
  readonly reasoning: ReactNode;
  readonly onToggle: () => void;
}) {
  const translate = useInterfaceTranslator().message;
  return (
    <>
      {activityStatus !== undefined ? (
        <ComposerActivityIcon status={activityStatus} />
      ) : (
        <ComposerBanner.Icon>
          <ListTodoIcon />
        </ComposerBanner.Icon>
      )}
      <ComposerBanner.Content render={<div />}>
        {activityStatus !== undefined ? (
          <ComposerActivityLabel status={activityStatus} />
        ) : (
          <span className="shrink-0 text-muted-foreground">
            {translate("chat.composer.tasks.title")}
          </span>
        )}
        {activityStatus !== undefined ? <ComposerBanner.Separator /> : null}
        <span
          className="min-w-0 flex-1 truncate text-left font-medium text-foreground/80"
          data-composer-task-current="true"
        >
          {progress.step}
        </span>
        {activityStatus?.kind === "working" ? activityStatus.reasoning : reasoning}
      </ComposerBanner.Content>
      <ComposerBanner.Actions>
        <ComposerActivityTokenMetrics status={activityStatus} />
        <button
          type="button"
          className="flex shrink-0 cursor-pointer items-center gap-1 rounded-lg hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-ring"
          aria-expanded={expanded}
          aria-label={translate("chat.composer.tasks.label", {
            completed: progress.completedSteps,
            total: progress.totalSteps,
            step: progress.step,
          })}
          data-composer-tasks-badge="true"
          onClick={onToggle}
          onPointerDown={(event) => event.preventDefault()}
        >
          <ComposerBanner.Count
            className={progress.completedSteps >= progress.totalSteps ? "text-success" : undefined}
            data-composer-task-progress="true"
          >
            <RollingNumber text={String(progress.completedSteps)} />/
            <RollingNumber text={String(progress.totalSteps)} />
          </ComposerBanner.Count>
          <TaskSegments className="hidden w-20 sm:flex" steps={steps} />
          <ComposerBanner.ToggleIcon expanded={expanded} />
        </button>
      </ComposerBanner.Actions>
    </>
  );
}

export const ComposerTasksBadge = memo(function ComposerTasksBadge({
  expanded,
  onToggle,
  placement = "tab",
  progress,
  steps,
  activityStatus,
  reasoning,
}: {
  readonly expanded: boolean;
  readonly onToggle: () => void;
  readonly placement?: "inline" | "tab";
  readonly progress: ComposerTasksProgress;
  readonly steps: readonly ComposerTaskStep[];
  readonly activityStatus?: ComposerActivityStatus | undefined;
  /** Live reasoning to show when the working status itself lives in the chat header. */
  readonly reasoning?: ReactNode;
}) {
  if (progress.totalSteps <= 0) return null;

  const content = (
    <ComposerBanner.Row>
      <TaskSummary
        expanded={expanded}
        progress={progress}
        steps={steps}
        activityStatus={activityStatus}
        reasoning={reasoning}
        onToggle={onToggle}
      />
    </ComposerBanner.Row>
  );
  return placement === "inline" ? (
    content
  ) : (
    <ComposerBanner.Root
      data-composer-shoulder-tab
      variant={activityStatus ? composerActivityVariant(activityStatus) : "activity"}
    >
      {content}
    </ComposerBanner.Root>
  );
});

export const ComposerTasksContent = memo(function ComposerTasksContent({
  expanded,
  onToggle,
  progress,
  steps,
  activityStatus,
  reasoning,
}: {
  readonly expanded: boolean;
  readonly onToggle: () => void;
  readonly progress: ComposerTasksProgress;
  readonly steps: readonly ComposerTaskStep[];
  readonly activityStatus?: ComposerActivityStatus | undefined;
  readonly reasoning?: ReactNode;
}) {
  const translate = useInterfaceTranslator().message;
  return (
    <div
      data-chat-composer-collapsed-controls="true"
      data-chat-composer-tasks-drawer={expanded ? "true" : undefined}
    >
      <ComposerTasksBadge
        expanded={expanded}
        onToggle={onToggle}
        placement="inline"
        progress={progress}
        steps={steps}
        activityStatus={activityStatus}
        reasoning={reasoning}
      />
      {expanded ? (
        <ComposerBanner.Scroll data-composer-tasks-scroll="true">
          <ComposerBanner.Children
            render={<ul />}
            className="gap-y-1 py-2"
            aria-label={translate("chat.composer.tasks.listAria", {
              completed: progress.completedSteps,
              total: progress.totalSteps,
            })}
            data-composer-tasks-list="true"
          >
            {keyedTaskSteps(steps).map(({ key, step }) => (
              <ComposerBanner.Row key={key} render={<li />} className="items-start py-1 pe-2">
                <ComposerBanner.Icon
                  className={cn(
                    "h-4",
                    step.status === "completed"
                      ? "text-success"
                      : step.status === "inProgress"
                        ? "text-primary"
                        : "text-muted-foreground/40",
                  )}
                >
                  {step.status === "completed" ? (
                    <CheckIcon />
                  ) : step.status === "inProgress" ? (
                    <CircleDotIcon />
                  ) : (
                    <CircleIcon />
                  )}
                </ComposerBanner.Icon>
                <ComposerBanner.Content
                  className={cn(
                    "block wrap-anywhere",
                    step.status === "completed"
                      ? "text-muted-foreground/55"
                      : step.status === "inProgress"
                        ? "text-foreground/90"
                        : "text-muted-foreground/70",
                  )}
                >
                  <span className="sr-only">
                    {translate(
                      step.status === "completed"
                        ? "chat.composer.tasks.completed"
                        : step.status === "inProgress"
                          ? "chat.composer.tasks.inProgress"
                          : "chat.composer.tasks.pending",
                    )}
                    :
                  </span>
                  {step.step}
                </ComposerBanner.Content>
                <ComposerBanner.Actions>
                  <span
                    className="w-12 text-right text-3xs/4 text-muted-foreground/45 tabular-nums"
                    data-composer-task-duration="true"
                  >
                    {step.durationMs !== undefined
                      ? formatDuration(step.durationMs)
                      : step.status === "inProgress"
                        ? translate("chat.composer.tasks.now")
                        : null}
                  </span>
                </ComposerBanner.Actions>
              </ComposerBanner.Row>
            ))}
          </ComposerBanner.Children>
        </ComposerBanner.Scroll>
      ) : null}
    </div>
  );
});

export const ComposerTasksDrawer = memo(function ComposerTasksDrawer({
  onCollapse,
  ...props
}: Omit<ComponentProps<typeof ComposerTasksContent>, "expanded" | "onToggle"> & {
  readonly onCollapse: () => void;
}) {
  return (
    <ComposerBanner.Attachment>
      <ComposerBanner.Root
        variant={props.activityStatus ? composerActivityVariant(props.activityStatus) : "activity"}
      >
        <ComposerTasksContent {...props} expanded onToggle={onCollapse} />
      </ComposerBanner.Root>
    </ComposerBanner.Attachment>
  );
});
