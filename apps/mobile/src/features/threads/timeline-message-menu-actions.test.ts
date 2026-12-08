import { describe, expect, it } from "vite-plus/test";

import { timelineMessageMenuActions } from "./timeline-message-menu-actions";

describe("timeline message menu", () => {
  const all = {
    canReply: true,
    copyText: "Answer",
    fork: { disabled: false },
    canEdit: true,
    canRewind: true,
    historyEditable: true,
  };

  it("lists every action the message allows, not only editing", () => {
    expect(timelineMessageMenuActions(all).map((action) => action.id)).toEqual([
      "reply",
      "copy",
      "fork",
      "edit",
      "rewind",
    ]);
  });

  it("keeps each action's own permission", () => {
    // A running thread blocks history edits but not replying, copying or a ready fork.
    expect(timelineMessageMenuActions({ ...all, historyEditable: false })).toEqual([
      { id: "reply", disabled: false },
      { id: "copy", disabled: false },
      { id: "fork", disabled: false },
      { id: "edit", disabled: true },
      { id: "rewind", disabled: true },
    ]);
    expect(
      timelineMessageMenuActions({
        canReply: false,
        copyText: "  ",
        fork: { disabled: true },
        canEdit: false,
        canRewind: false,
        historyEditable: true,
      }),
    ).toEqual([{ id: "fork", disabled: true }]);
    expect(
      timelineMessageMenuActions({ ...all, fork: null, canReply: false }).map(
        (action) => action.id,
      ),
    ).toEqual(["copy", "edit", "rewind"]);
  });
});
