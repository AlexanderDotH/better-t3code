import type { AgentAppBlock } from "@t3tools/shared/agentUi";
import { lazy, Suspense, type ReactNode } from "react";

// The composer draws this card, so OpenUI loads only once a draft or message holds an app.
const AgentAppPreview = lazy(() =>
  import("./AgentAppPreview").then((module) => ({ default: module.AgentAppPreview })),
);

/** A saved app in a draft or a sent message: a small preview in place of its source. */
export function AgentAppPreviewCard({
  app,
  action,
}: {
  readonly app: AgentAppBlock;
  readonly action?: ReactNode;
}) {
  return (
    <div
      role="group"
      aria-label={app.name}
      className="flex w-96 max-w-full select-none items-center gap-3 whitespace-normal rounded-xl border border-border bg-card p-1.5 pe-2 text-start text-card-foreground leading-normal"
      data-agent-app-preview-card=""
    >
      <div
        inert
        aria-hidden
        data-thread-find-ignore
        className="pointer-events-none relative flex aspect-[2/1] w-2/5 max-w-40 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted/60 bg-linear-to-br from-primary/20 to-transparent"
      >
        <Suspense fallback={null}>
          <AgentAppPreview document={app.document} size="thumbnail" />
        </Suspense>
      </div>
      <div className="min-w-0 flex-1">
        <span className="block truncate font-medium text-sm">{app.name}</span>
        {app.description ? (
          <span className="line-clamp-2 text-muted-foreground text-xs wrap-anywhere">
            {app.description}
          </span>
        ) : null}
      </div>
      {action}
    </div>
  );
}
