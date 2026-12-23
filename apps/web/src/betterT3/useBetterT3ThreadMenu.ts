import type { ScopedThreadRef } from "@t3tools/contracts";

import { readThreadHidden, setThreadsHidden, useHideThreads } from "../hooks/useHiddenProjects";
import type { BetterT3ThreadMenuState } from "./threadMenu";

/** The fork's entries of a thread's own menu (header and palette) and what choosing one does. */
export function useBetterT3ThreadMenu() {
  const hideThreads = useHideThreads();
  return {
    state: (threadRef: ScopedThreadRef): BetterT3ThreadMenuState => ({
      isHidden: readThreadHidden(threadRef),
    }),
    run: (action: string, threadRef: ScopedThreadRef, thread: { readonly title: string }) => {
      if (action === "hide-thread") hideThreads([{ ref: threadRef, title: thread.title }]);
      if (action === "show-thread") setThreadsHidden([threadRef], false);
    },
  };
}
