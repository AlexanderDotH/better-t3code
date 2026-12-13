import { describe, expect, it } from "vite-plus/test";

import {
  clampThreadSidebarWidth,
  resolveInitialThreadSidebarWidth,
  resolveThreadSidebarMaximumWidth,
  THREAD_MAIN_CONTENT_MIN_WIDTH,
  resolveThreadSidebarMinimumWidth,
} from "./threadSidebarWidth";

const minimumWidth = resolveThreadSidebarMinimumWidth(0, 16);
const renderedWidth = (preferredWidth: number, viewportWidth: number) =>
  clampThreadSidebarWidth(
    preferredWidth,
    minimumWidth,
    resolveThreadSidebarMaximumWidth(viewportWidth, minimumWidth),
  );

describe("thread sidebar width", () => {
  it("uses the default width when no preference is stored", () => {
    expect(resolveInitialThreadSidebarWidth(null)).toBe(256);
  });

  it("uses a stored width in the initial render", () => {
    expect(resolveInitialThreadSidebarWidth(360)).toBe(360);
  });

  it("clamps a stored width to the sidebar minimum", () => {
    expect(resolveInitialThreadSidebarWidth(120)).toBe(minimumWidth);
  });

  it("leaves enough room for the main content on a smaller window", () => {
    const viewportWidth = 1000;

    expect(renderedWidth(900, viewportWidth)).toBe(viewportWidth - THREAD_MAIN_CONTENT_MIN_WIDTH);
  });

  it("keeps the sidebar minimum when the whole layout is narrower than its minimums", () => {
    expect(renderedWidth(900, 700)).toBe(minimumWidth);
  });

  it("reclamps a wide sidebar while the window narrows and restores it when room returns", () => {
    const preferredSidebarWidth = 700;

    expect(renderedWidth(preferredSidebarWidth, 1_400)).toBe(preferredSidebarWidth);
    expect(renderedWidth(preferredSidebarWidth, 840)).toBe(minimumWidth);
    expect(renderedWidth(preferredSidebarWidth, 1_400)).toBe(preferredSidebarWidth);
  });
});
