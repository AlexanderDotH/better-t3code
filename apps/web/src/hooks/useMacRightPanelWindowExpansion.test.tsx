import { useLayoutEffect } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  type RightPanelWindowResize,
  useMacRightPanelWindowExpansion,
  useRightPanelWindowResize,
} from "./useMacRightPanelWindowExpansion";

const mockSettings = vi.hoisted(() => ({ sidebarPosition: "left" as "left" | "right" }));

vi.mock("../env", () => ({ isMacElectron: true }));
vi.mock("./useSettings", () => ({
  useClientSettings: (select: (settings: typeof mockSettings) => unknown) => select(mockSettings),
}));

let renderer: ReactTestRenderer;
let expansion: ReturnType<typeof useMacRightPanelWindowExpansion>;
let windowResize: RightPanelWindowResize | null;
let frames: Array<FrameRequestCallback | null>;
const setWindowExpansion = vi.fn(
  async ({ panelWidth }: { panelWidth: number | null }) => panelWidth !== null,
);
let storedItems: Map<string, string>;
let zoomFactor: number;

function Panel({ open }: { open: boolean }) {
  const result = useMacRightPanelWindowExpansion({
    panelWidthStorageKey: "test-panel-width",
    defaultPanelWidth: 540,
  });
  const resize = useRightPanelWindowResize();
  useLayoutEffect(() => {
    expansion = result;
    windowResize = resize;
  });
  return <div data-open={open} />;
}

beforeEach(() => {
  mockSettings.sidebarPosition = "left";
  setWindowExpansion.mockReset();
  setWindowExpansion.mockImplementation(async ({ panelWidth }) => panelWidth !== null);
  storedItems = new Map<string, string>();
  zoomFactor = 1;
  frames = [];
  const browserWindow = Object.assign(new EventTarget(), {
    innerWidth: 1000,
    requestAnimationFrame: (callback: FrameRequestCallback) => frames.push(callback),
    cancelAnimationFrame: (frame: number) => {
      frames[frame - 1] = null;
    },
    desktopBridge: {
      setRightPanelWindowExpansion: setWindowExpansion,
      getWindowZoomFactor: () => zoomFactor,
    },
    localStorage: {
      getItem: (key: string) => storedItems.get(key) ?? null,
      setItem: (key: string, value: string) => storedItems.set(key, value),
      removeItem: (key: string) => storedItems.delete(key),
    },
  });

  vi.stubGlobal("window", browserWindow);
});

afterEach(async () => {
  await act(async () => {
    await renderer?.unmount();
  });
  vi.unstubAllGlobals();
});

async function runFrames() {
  await act(async () => {
    for (const frame of frames.splice(0)) frame?.(0);
  });
}

describe("macOS right-panel window expansion", () => {
  it("opens the panel before the window grows, then restores on the next expand-button click", async () => {
    await act(async () => {
      renderer = create(<Panel open={false} />);
    });
    expect(expansion.expanded).toBe(false);
    expect(setWindowExpansion).not.toHaveBeenCalled();

    await act(async () => {
      expect(await expansion.prepareOpen()).toBe(true);
    });
    // The panel is laid out at no width beside the unchanged chat before the window moves.
    expect(setWindowExpansion).not.toHaveBeenCalled();
    expect(windowResize).toEqual({
      direction: "right",
      fromWidth: 0,
      panelWidth: 540,
      viewportWidth: 1000,
    });

    await act(async () => {
      await renderer.update(<Panel open />);
    });
    await runFrames();
    expect(setWindowExpansion).toHaveBeenCalledExactlyOnceWith({
      panelWidth: 540,
      direction: "right",
    });
    expect(expansion.expanded).toBe(true);
    expect(windowResize).toBeNull();
    await act(async () => {
      await expansion.toggle();
    });
    expect(expansion.expanded).toBe(false);
    expect(setWindowExpansion).toHaveBeenLastCalledWith({ panelWidth: null, direction: "right" });
  });

  it("does not change window size on its own when the panel opens or closes", async () => {
    await act(async () => {
      renderer = create(<Panel open={false} />);
    });
    await act(async () => {
      await renderer.update(<Panel open />);
    });
    expect(setWindowExpansion).not.toHaveBeenCalled();

    await act(async () => {
      await expansion.toggle();
    });
    expect(expansion.expanded).toBe(true);
    await act(async () => {
      await renderer.update(<Panel open={false} />);
    });
    expect(expansion.expanded).toBe(true);
    await act(async () => {
      await renderer.update(<Panel open />);
    });
    expect(setWindowExpansion).toHaveBeenCalledTimes(1);
  });

  it("keeps the button state across a chat or route remount", async () => {
    await act(async () => {
      renderer = create(<Panel open />);
    });
    await act(async () => {
      await expansion.toggle();
    });
    await act(async () => {
      await renderer.unmount();
    });
    await act(async () => {
      renderer = create(<Panel open={false} />);
    });
    expect(expansion.expanded).toBe(true);
    expect(setWindowExpansion).toHaveBeenCalledTimes(1);
  });

  it("expands away from the project sidebar and collapses toward the original side", async () => {
    mockSettings.sidebarPosition = "right";
    await act(async () => {
      renderer = create(<Panel open />);
    });
    await act(async () => {
      await expansion.toggle();
    });
    expect(expansion.direction).toBe("left");
    expect(setWindowExpansion).toHaveBeenLastCalledWith({ panelWidth: 540, direction: "left" });
    expect(expansion.expanded).toBe(true);

    mockSettings.sidebarPosition = "left";
    await act(async () => {
      await renderer.update(<Panel open />);
    });
    await act(async () => {
      await expansion.toggle();
    });
    expect(setWindowExpansion).toHaveBeenLastCalledWith({ panelWidth: null, direction: "left" });
  });

  it("keeps the button unpressed when the display has no room and retries on click", async () => {
    setWindowExpansion.mockResolvedValue(false);
    await act(async () => {
      renderer = create(<Panel open />);
    });
    await act(async () => {
      await expansion.toggle();
    });
    expect(expansion.expanded).toBe(false);

    setWindowExpansion.mockImplementation(async ({ panelWidth }) => panelWidth !== null);
    await act(async () => {
      await expansion.toggle();
    });
    expect(expansion.expanded).toBe(true);
  });

  it("grows the window by the visible panel width and keeps the panel at that width", async () => {
    storedItems.set("test-panel-width", "800");
    vi.stubGlobal("document", {
      querySelectorAll: () => [
        { getBoundingClientRect: () => ({ width: 0 }) },
        { getBoundingClientRect: () => ({ width: 420 }) },
      ],
    });
    await act(async () => {
      renderer = create(<Panel open />);
    });
    await act(async () => {
      await expansion.toggle();
    });
    expect(setWindowExpansion).toHaveBeenCalledExactlyOnceWith({
      panelWidth: 420,
      direction: "right",
    });
    expect(storedItems.get("test-panel-width")).toBe("420");
    expect(windowResize).toBeNull();

    // Collapsing with the panel showing shrinks the panel with the window instead of the chat.
    let finishCollapse!: (applied: boolean) => void;
    setWindowExpansion.mockImplementationOnce(
      () => new Promise<boolean>((resolve) => (finishCollapse = resolve)),
    );
    let collapse!: Promise<boolean>;
    await act(async () => {
      collapse = expansion.toggle();
    });
    expect(windowResize).toEqual({
      direction: "right",
      fromWidth: 420,
      panelWidth: 420,
      viewportWidth: 1000,
    });
    await act(async () => {
      finishCollapse(false);
      await collapse;
    });
    expect(windowResize).toBeNull();
    expect(expansion.expanded).toBe(false);
  });

  it("keeps the saved panel width when the window cannot expand", async () => {
    storedItems.set("test-panel-width", "800");
    setWindowExpansion.mockResolvedValue(false);
    vi.stubGlobal("document", {
      querySelectorAll: () => [{ getBoundingClientRect: () => ({ width: 420 }) }],
    });
    await act(async () => {
      renderer = create(<Panel open />);
    });
    await act(async () => {
      await expansion.toggle();
    });
    expect(storedItems.get("test-panel-width")).toBe("800");
  });

  it("converts the panel width to window units at the app zoom", async () => {
    zoomFactor = 1.25;
    await act(async () => {
      renderer = create(<Panel open={false} />);
    });
    await act(async () => {
      await expansion.prepareOpen();
    });
    await runFrames();
    expect(setWindowExpansion).toHaveBeenCalledExactlyOnceWith({
      panelWidth: 675,
      direction: "right",
    });
  });

  it("leaves the window alone when opening the prepared panel is cancelled", async () => {
    await act(async () => {
      renderer = create(<Panel open={false} />);
    });
    await act(async () => {
      await expansion.prepareOpen();
    });
    await act(async () => {
      expansion.cancelPreparedOpen();
    });
    await runFrames();
    expect(setWindowExpansion).not.toHaveBeenCalled();
    expect(expansion.preparing).toBe(false);
    expect(windowResize).toBeNull();
  });
});
