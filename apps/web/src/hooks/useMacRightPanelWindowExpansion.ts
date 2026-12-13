import * as Schema from "effect/Schema";
import { useSyncExternalStore } from "react";

import { isMacElectron } from "../env";
import { PREVIEW_PANEL_MIN_WIDTH } from "../rightPanelLayout";
import { getLocalStorageItem, writeLocalStorageValue } from "./useLocalStorage";
import { useClientSettings } from "./useSettings";

type Direction = "left" | "right";

/**
 * While the window grows or shrinks for the right panel, the panel takes exactly what the window
 * gains or loses, so the chat beside it keeps its width. Widths are CSS pixels.
 */
export interface RightPanelWindowResize {
  readonly direction: Direction;
  /** The panel's width when the window started to move. */
  readonly fromWidth: number;
  /** The panel never grows past this width. */
  readonly panelWidth: number;
  /** The viewport's width when the window started to move. */
  readonly viewportWidth: number;
}

interface ExpansionState {
  expanded: boolean;
  preparing: boolean;
  direction: Direction | null;
  resize: RightPanelWindowResize | null;
}

const INITIAL_STATE: ExpansionState = {
  expanded: false,
  preparing: false,
  direction: null,
  resize: null,
};

function createExpansionStore() {
  let state = INITIAL_STATE;
  const listeners = new Set<() => void>();
  return {
    getSnapshot: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    set: (next: ExpansionState) => {
      state = next;
      for (const listener of listeners) listener();
    },
    /** The frame that starts a prepared expansion, until it runs or is cancelled. */
    pendingFrame: null as number | null,
  };
}

const stores = new WeakMap<Window, ReturnType<typeof createExpansionStore>>();
const serverStore = createExpansionStore();

function getExpansionStore() {
  if (typeof window === "undefined") return serverStore;
  let store = stores.get(window);
  if (!store) {
    store = createExpansionStore();
    stores.set(window, store);
  }
  return store;
}

function savedPanelWidth(storageKey: string): number | null {
  try {
    return getLocalStorageItem(storageKey, Schema.Finite);
  } catch {
    return null;
  }
}

function panelWidthForExpansion(storageKey: string, defaultWidth: number): number {
  const saved = savedPanelWidth(storageKey);
  return saved === null ? defaultWidth : Math.max(PREVIEW_PANEL_MIN_WIDTH, saved);
}

function visibleInlinePanelWidth(): number | null {
  if (typeof document === "undefined") return null;
  for (const panel of document.querySelectorAll('[data-preview-panel-mode="inline"]')) {
    const { width } = panel.getBoundingClientRect();
    if (width > 0) return width;
  }
  return null;
}

/** The inline right panel's resize while the window moves for it, or null. */
export function useRightPanelWindowResize(): RightPanelWindowResize | null {
  const store = getExpansionStore();
  return useSyncExternalStore(
    store.subscribe,
    () => store.getSnapshot().resize,
    () => null,
  );
}

export function useMacRightPanelWindowExpansion({
  panelWidthStorageKey,
  defaultPanelWidth,
}: {
  panelWidthStorageKey: string;
  defaultPanelWidth: number;
}) {
  const store = getExpansionStore();
  const { expanded, preparing } = useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    () => INITIAL_STATE,
  );
  const sidebarPosition = useClientSettings((settings) => settings.sidebarPosition);
  const direction: Direction = sidebarPosition === "right" ? "left" : "right";
  const expandWindow = isMacElectron
    ? window.desktopBridge?.setRightPanelWindowExpansion
    : undefined;

  const request = async (
    panelWidth: number | null,
    requestDirection: Direction,
    resize: RightPanelWindowResize | null,
  ) => {
    if (!expandWindow) return false;
    store.set({ ...store.getSnapshot(), preparing: true, resize });
    try {
      // Panel widths are CSS pixels; window bounds are not scaled by the app zoom.
      const zoomFactor = window.desktopBridge?.getWindowZoomFactor() ?? 1;
      const applied = await expandWindow({
        panelWidth: panelWidth === null ? null : Math.round(panelWidth * zoomFactor),
        direction: requestDirection,
      });
      store.set({
        expanded: panelWidth !== null && applied,
        preparing: false,
        direction: panelWidth !== null && applied ? requestDirection : null,
        resize: null,
      });
      return applied;
    } catch {
      store.set({ ...store.getSnapshot(), preparing: false, resize: null });
      return false;
    }
  };

  const expandBy = async (panelWidth: number, resize: RightPanelWindowResize | null) => {
    const saved = savedPanelWidth(panelWidthStorageKey);
    // The wider window lifts the panel's width cap, so save the width before it grows.
    writeLocalStorageValue(panelWidthStorageKey, panelWidth, panelWidth, Schema.Finite);
    const applied = await request(panelWidth, direction, resize);
    if (!applied && saved !== null) {
      writeLocalStorageValue(panelWidthStorageKey, saved, saved, Schema.Finite);
    }
    return applied;
  };

  // Resolves as soon as the caller should open the panel. The panel opens at no width beside the
  // unchanged chat, and the window starts to grow on the next frame, once that layout is in place.
  // If the window cannot grow, the panel then takes its width from the chat like any other open.
  const prepareOpen = () => {
    if (!expandWindow || store.getSnapshot().preparing) return Promise.resolve(false);
    const panelWidth = panelWidthForExpansion(panelWidthStorageKey, defaultPanelWidth);
    const resize = { direction, fromWidth: 0, panelWidth, viewportWidth: window.innerWidth };
    store.set({ ...store.getSnapshot(), preparing: true, resize });
    store.pendingFrame = window.requestAnimationFrame(() => {
      store.pendingFrame = null;
      void expandBy(panelWidth, resize);
    });
    return Promise.resolve(true);
  };
  const toggle = () => {
    const current = store.getSnapshot();
    if (!expandWindow || current.preparing) return Promise.resolve(false);
    if (current.expanded) {
      const restoreDirection = current.direction ?? direction;
      const panelWidth = visibleInlinePanelWidth();
      return request(
        null,
        restoreDirection,
        panelWidth === null
          ? null
          : {
              direction: restoreDirection,
              fromWidth: panelWidth,
              panelWidth,
              viewportWidth: window.innerWidth,
            },
      );
    }
    return expandBy(
      visibleInlinePanelWidth() ?? panelWidthForExpansion(panelWidthStorageKey, defaultPanelWidth),
      null,
    );
  };
  const cancelPreparedOpen = () => {
    if (store.pendingFrame === null) return;
    window.cancelAnimationFrame(store.pendingFrame);
    store.pendingFrame = null;
    store.set({ ...store.getSnapshot(), preparing: false, resize: null });
  };

  return {
    available: expandWindow !== undefined,
    expanded,
    preparing,
    direction,
    toggle,
    prepareOpen,
    cancelPreparedOpen,
  };
}
