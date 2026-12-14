import { animationDuration } from "~/animationSpeed";
import { isLargeMotionActive } from "~/largeMotion";
import { createFlightGhost, flyGhost } from "./ghostFlight";

const FLIGHT_DURATION_MS = 340;
const FADE_FROM = 2 / 3;
const MAX_WAIT_FRAMES = 6;
const SAME_TAB_WAIT_FRAMES = 3;

// The narrow layout keeps a sheet copy of the tabs mounted; only the docked panel's tab is a target.
function visibleActiveTab(): HTMLElement | null {
  for (const tab of document.querySelectorAll<HTMLElement>(
    "[data-right-panel-tab-list] [data-active-tab='true']",
  )) {
    if (tab.closest("[role='dialog']")) continue;
    if (tab.getBoundingClientRect().width > 0) return tab;
  }
  return null;
}

/** Flies a copy of `source` to the right panel tab that opens for it. Call it right after the open handler ran. */
export function flyToRightPanelTab(source: HTMLElement): void {
  if (!isLargeMotionActive()) return;
  const from = source.getBoundingClientRect();
  if (from.width <= 0 || from.height <= 0) return;
  const ghost = createFlightGhost(source);
  const previous = visibleActiveTab();
  let frames = 0;
  const fly = (tab: HTMLElement) => {
    flyGhost({
      ghost,
      from: { x: from.left, y: from.top },
      durationMs: animationDuration("large", FLIGHT_DURATION_MS),
      fadeFrom: FADE_FROM,
      getTarget: () => {
        if (!tab.isConnected) return null;
        const bounds = tab.getBoundingClientRect();
        if (bounds.width <= 0) return null;
        return new DOMRect(
          bounds.left + (bounds.width - from.width) / 2,
          bounds.top + (bounds.height - from.height) / 2,
          from.width,
          from.height,
        );
      },
    });
  };
  const find = () => {
    frames += 1;
    const tab = visibleActiveTab();
    if (tab && (tab !== previous || frames >= SAME_TAB_WAIT_FRAMES)) {
      fly(tab);
      return;
    }
    if (frames < MAX_WAIT_FRAMES) requestAnimationFrame(find);
  };
  requestAnimationFrame(find);
}
