import type * as Electron from "electron";

type WindowBounds = Pick<Electron.Rectangle, "x" | "y" | "width" | "height">;

/** The bounds a window takes when it grows by the right panel's width into free display space. */
export function expandedRightPanelWindowBounds(
  windowBounds: WindowBounds,
  displayBounds: WindowBounds,
  panelWidth: number,
  direction: "left" | "right",
  fitsWithinDisplay: (windowBounds: WindowBounds, displayBounds: WindowBounds) => boolean,
): WindowBounds | null {
  if (
    !Number.isFinite(panelWidth) ||
    panelWidth <= 0 ||
    !fitsWithinDisplay(windowBounds, displayBounds)
  ) {
    return null;
  }
  const availableWidth =
    direction === "left"
      ? windowBounds.x - displayBounds.x
      : displayBounds.x + displayBounds.width - windowBounds.x - windowBounds.width;
  const addedWidth = Math.min(Math.floor(panelWidth), availableWidth);
  if (addedWidth <= 0) return null;
  return {
    ...windowBounds,
    x: direction === "left" ? windowBounds.x - addedWidth : windowBounds.x,
    width: windowBounds.width + addedWidth,
  };
}

/**
 * Widens the macOS window while the right panel is open and gives the width back when it closes.
 * The window's own bounds stay the ones to remember.
 */
export function makeRightPanelWindowExpansion(deps: {
  readonly boundsEqual: (left: WindowBounds, right: WindowBounds) => boolean;
  readonly fitsWithinDisplay: (windowBounds: WindowBounds, displayBounds: WindowBounds) => boolean;
  readonly displayBoundsFor: (windowBounds: WindowBounds) => WindowBounds;
}) {
  const expansions = new WeakMap<
    Electron.BrowserWindow,
    {
      originalBounds: WindowBounds;
      expandedBounds: WindowBounds;
      panelWidth: number;
      direction: "left" | "right";
      restorePending: boolean;
      animating: boolean;
    }
  >();

  const animateWindowBounds = (window: Electron.BrowserWindow, bounds: WindowBounds) => {
    const resized = new Promise<void>((resolve) => window.once("resized", () => resolve()));
    window.setBounds(bounds, true);
    return resized;
  };

  const restore = async (window: Electron.BrowserWindow) => {
    const expansion = expansions.get(window);
    if (!expansion) return;
    if (window.isFullScreen() || window.isMaximized()) {
      expansion.restorePending = true;
      return;
    }
    if (expansion.animating || deps.boundsEqual(window.getBounds(), expansion.expandedBounds)) {
      expansion.animating = true;
      await animateWindowBounds(window, expansion.originalBounds);
    }
    expansions.delete(window);
  };

  return {
    /** The bounds to remember while the window is widened, null when it is not. */
    originalBounds: (window: Electron.BrowserWindow, bounds: WindowBounds): WindowBounds | null => {
      const expansion = expansions.get(window);
      return expansion &&
        (expansion.animating || deps.boundsEqual(bounds, expansion.expandedBounds))
        ? expansion.originalBounds
        : null;
    },
    /** A restore asked for while fullscreen or maximized runs once the window leaves that state. */
    restoreIfPending: (window: Electron.BrowserWindow) => {
      if (expansions.get(window)?.restorePending) void restore(window);
    },
    /** Widens by `panelWidth`, or restores with null. Resolves true while the window is widened. */
    set: async (
      window: Electron.BrowserWindow,
      panelWidth: number | null,
      direction: "left" | "right",
    ): Promise<boolean> => {
      if (panelWidth === null) {
        await restore(window);
        return false;
      }
      if (window.isFullScreen() || window.isMaximized()) return false;
      let originalBounds = window.getBounds();
      const expansion = expansions.get(window);
      if (expansion) {
        if (deps.boundsEqual(originalBounds, expansion.expandedBounds)) {
          if (expansion.panelWidth === panelWidth && expansion.direction === direction) {
            expansion.restorePending = false;
            return true;
          }
          await restore(window);
          originalBounds = window.getBounds();
        }
        expansions.delete(window);
      }
      const displayBounds = deps.displayBoundsFor(originalBounds);
      const requestedBounds = expandedRightPanelWindowBounds(
        originalBounds,
        displayBounds,
        panelWidth,
        direction,
        deps.fitsWithinDisplay,
      );
      if (requestedBounds === null) return false;
      const pendingExpansion = {
        originalBounds,
        expandedBounds: requestedBounds,
        panelWidth,
        direction,
        restorePending: false,
        animating: true,
      };
      expansions.set(window, pendingExpansion);
      await animateWindowBounds(window, requestedBounds);
      const expandedBounds = window.getBounds();
      if (
        expandedBounds.width > originalBounds.width &&
        deps.fitsWithinDisplay(expandedBounds, displayBounds)
      ) {
        pendingExpansion.expandedBounds = expandedBounds;
        pendingExpansion.animating = false;
        return true;
      }
      await animateWindowBounds(window, originalBounds);
      expansions.delete(window);
      return false;
    },
  };
}
