import type { ArchivePage } from "@t3tools/shared/agentUiArchiveList";
import { useGT } from "gt-react-native";
import { use, useEffect, useEffectEvent, useState, useSyncExternalStore } from "react";
import { AppState, View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { Button } from "../../components/ui/Button";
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
    const range = AppState.currentState === "active" ? inView() : null;
    if (range !== null) void list.refresh(...range);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- polls the environment, which does not report finished files
  useEffect(() => {
    const timer = setInterval(() => refresh(), REFRESH_MS);
    return () => clearInterval(timer);
  }, []);
}

/** The place after the last or before the first row while more is read. Its height never changes. */
export function ArchiveListEnd(props: {
  readonly state: "idle" | "loading" | "failed";
  readonly onRetry: () => void;
}) {
  const gt = useGT();
  return (
    <View className="h-14 items-center justify-center">
      {props.state === "failed" ? (
        <Button label={gt`Try again`} tone="secondary" size="compact" onPress={props.onRetry} />
      ) : props.state === "loading" ? (
        <AppActivityIndicator size="small" colorClassName="accent-foreground-muted" />
      ) : null}
    </View>
  );
}
