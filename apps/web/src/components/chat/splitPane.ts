import type { ScopedThreadRef } from "@t3tools/contracts";
import { createContext, use } from "react";

export const INACTIVE_SPLIT_PANE_SELECTOR = '[data-split-pane][data-active="false"]';

export const SplitPaneContext = createContext<{
  readonly threadRef: ScopedThreadRef;
  readonly active: boolean;
  readonly visible: boolean;
  readonly width: number;
} | null>(null);

export function useSplitPane() {
  return use(SplitPaneContext);
}
