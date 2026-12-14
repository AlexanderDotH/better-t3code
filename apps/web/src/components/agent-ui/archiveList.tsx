import type { ArchivePage } from "@t3tools/shared/agentUiArchiveList";
import { T } from "gt-react";
import { use, useEffect, useEffectEvent, useState, useSyncExternalStore } from "react";

import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { AgentUiArchiveListsContext } from "./context";

const REFRESH_MS = 15_000;

/** Everything read so far of the list `page` belongs to. Callers key their component by its query. */
export function useArchiveList(page: ArchivePage) {
  const open = use(AgentUiArchiveListsContext);
  const [list] = useState(() => open(page));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hands the document's newest answer to the list, which outlives this component
  useEffect(() => list.accept(page), [list, page]);
  return { list, ...useSyncExternalStore(list.subscribe, list.getState) };
}

/** Reads what is in view again now and then: a running analysis adds summaries to files there. */
export function useRefreshInView(
  list: ReturnType<typeof useArchiveList>["list"],
  inView: () => readonly [from: number, to: number] | null,
) {
  const refresh = useEffectEvent(() => {
    const range = document.hidden ? null : inView();
    if (range !== null) void list.refresh(...range);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- polls the environment, which does not report finished files
  useEffect(() => {
    const timer = window.setInterval(() => refresh(), REFRESH_MS);
    return () => window.clearInterval(timer);
  }, []);
}

/** The place after the last or before the first row while more is read. Its height never changes. */
export function ArchiveListEnd({
  state,
  onRetry,
}: {
  readonly state: "idle" | "loading" | "failed";
  readonly onRetry: () => void;
}) {
  return (
    <div className="flex h-11 items-center justify-center">
      {state === "failed" ? (
        <Button type="button" size="xs" variant="outline" onClick={onRetry}>
          <T>Try again</T>
        </Button>
      ) : state === "loading" ? (
        <Spinner tone="muted" size="md" />
      ) : null}
    </div>
  );
}
