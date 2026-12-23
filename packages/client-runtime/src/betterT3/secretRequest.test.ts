import { ThreadId, TurnItemId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { secretRequestAnswerInput, secretRequestDisplay } from "../secretRequest.ts";

const confirm = { kind: "vault_write", lines: ["Create login GitHub"] } as const;

describe("secretRequestDisplay", () => {
  it("calls a saved approval card approved, not a stored secret", () => {
    expect(secretRequestDisplay({ secretStatus: "pending", confirm }, "local")).toEqual({
      kind: "pending",
    });
    expect(secretRequestDisplay({ secretStatus: "pending", confirm }, "inherited")).toEqual({
      kind: "pending-elsewhere",
      label: "Waiting for approval in the original thread",
    });
    expect(secretRequestDisplay({ secretStatus: "saved", confirm }, "local")).toEqual({
      kind: "answered",
      outcome: "saved",
      label: "Approved",
    });
  });
});

describe("secretRequestAnswerInput", () => {
  it("approves without a value and never sends a blank secret", () => {
    const item = {
      id: TurnItemId.make("turn-item:1"),
      threadId: ThreadId.make("thread-1"),
      label: "1Password",
    };
    expect(secretRequestAnswerInput(item, { type: "approve" })).toBeNull();
    expect(secretRequestAnswerInput({ ...item, confirm }, { type: "approve" })).toEqual({
      threadId: item.threadId,
      turnItemId: item.id,
      answer: { type: "approve" },
    });
    expect(secretRequestAnswerInput(item, { type: "save", secret: "  " })).toBeNull();
    expect(
      secretRequestAnswerInput({ ...item, confirm }, { type: "save", secret: "token" }),
    ).toBeNull();
  });
});
