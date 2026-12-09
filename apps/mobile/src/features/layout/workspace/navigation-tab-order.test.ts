import { describe, expect, it } from "vite-plus/test";
import {
  effectiveHiddenNavigationTabs,
  navigationCustomizationAvailable,
  toggleNavigationTabVisibility,
  visibleNavigationTabs,
} from "./navigation-tab-order";

describe("navigation tab order", () => {
  it("keeps one workspace tab visible when restoring or editing saved tabs", () => {
    const hidden = ["pullRequests", "issues", "usage"];
    expect(navigationCustomizationAvailable()).toBe(true);
    expect(toggleNavigationTabVisibility(hidden, "threads")).toEqual(hidden);
    expect(visibleNavigationTabs(undefined, ["threads", ...hidden])).toEqual(["threads"]);
    expect(toggleNavigationTabVisibility(hidden, "issues")).toEqual(["pullRequests", "usage"]);
  });

  it("keeps the other shared entry available when its remembered holder is hidden", () => {
    const hidden = effectiveHiddenNavigationTabs(
      ["usage", "pullRequests"],
      "threads",
      "pullRequests",
    );
    expect(visibleNavigationTabs(undefined, hidden)).toEqual(["threads", "issues"]);
    const activeHidden = effectiveHiddenNavigationTabs(["issues"], "issues", "issues");
    expect(visibleNavigationTabs(undefined, activeHidden)).toEqual([
      "threads",
      "pullRequests",
      "usage",
    ]);
    expect(
      visibleNavigationTabs(
        undefined,
        effectiveHiddenNavigationTabs(["issues", "pullRequests"], "threads", "issues"),
      ),
    ).toEqual(["threads", "usage"]);
    expect(
      visibleNavigationTabs(undefined, effectiveHiddenNavigationTabs([], "threads", "issues")),
    ).toEqual(["threads", "issues", "usage"]);
  });
});
