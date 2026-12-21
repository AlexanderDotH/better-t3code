import type { ScopedThreadRef } from "@t3tools/contracts";
import { useEffect, useRef } from "react";

import { restoreFocusOnThreadEnter } from "../../lib/terminalFocus";
import { useSplitPane } from "./splitPane";

/** Restores thread focus as soon as the composer mounts. */
export function useFocusComposerOnThreadOpen(
  threadRef: ScopedThreadRef | null,
  root: HTMLElement | null,
  enabled: boolean,
  terminalOpen: boolean,
  focusComposer: () => void,
) {
  const split = useSplitPane() !== null;
  const previousPane = useRef<HTMLElement | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- restores DOM focus on thread entry and after the drawer opens or closes
  useEffect(() => {
    // Activating a mounted pane can start a text selection or put the caret mid-draft.
    const preserveFocus = split && previousPane.current === root;
    previousPane.current = !enabled && split ? root : null;
    if (!threadRef || !enabled || !root) return;
    return restoreFocusOnThreadEnter(threadRef, {
      root,
      preserveFocus,
      focusComposer: () => {
        // Keep focus on a sidebar rename input or the draft project picker trigger.
        const active = root.ownerDocument.activeElement;
        if (active?.matches("[data-sidebar-row] input, [data-draft-project-trigger]")) return;
        focusComposer();
      },
    });
  }, [
    threadRef,
    root,
    split,
    enabled,
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Drawer visibility changes also restore focus after explicit open/close actions.
    terminalOpen,
    focusComposer,
  ]);
}
