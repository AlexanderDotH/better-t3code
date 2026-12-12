import { observeResize } from "~/lib/observeResize";
import { useGT } from "gt-react";
import { useLayoutEffect, useRef, type ReactNode } from "react";
import { cn } from "../../lib/utils";

/** Follow new components in the cropped preview, then show the top of the finished app. */
export function AgentAppViewport({
  children,
  expanded,
  streaming,
  onExpand,
}: {
  children: ReactNode;
  expanded: boolean;
  streaming: boolean;
  onExpand: () => void;
}) {
  const gt = useGT();
  const viewport = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- track the rendered height, including late-loading images
  useLayoutEffect(() => {
    const box = viewport.current;
    const body = content.current;
    if (!box || !body) return;
    box.scrollTop = 0;
    if (expanded) return;
    const measure = () => {
      box.toggleAttribute("data-cropped", body.offsetHeight > box.clientHeight + 1);
      box.scrollTop = streaming ? body.offsetHeight : 0;
    };
    measure();
    return observeResize([box, body], measure);
  }, [expanded, streaming]);
  return (
    <div className="relative min-w-0">
      <div
        ref={viewport}
        data-agent-app-viewport=""
        className={cn(
          !expanded && "max-h-60 overflow-hidden bg-background/50",
          !expanded &&
            (streaming ? "data-cropped:mask-t-from-80%" : "data-cropped:mask-b-from-75%"),
        )}
      >
        <div ref={content} inert={!expanded} className={cn("min-w-0", !expanded && "p-4")}>
          {children}
        </div>
      </div>
      {!expanded && (
        <button
          type="button"
          className="absolute inset-0 w-full cursor-zoom-in"
          tabIndex={-1}
          aria-hidden="true"
          aria-label={gt`Expand`}
          onClick={onExpand}
        />
      )}
    </div>
  );
}
