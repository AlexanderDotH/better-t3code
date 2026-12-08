import { SecretRequestError, ThreadId, TurnItemId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  secretRequestAnswerInput,
  secretRequestDisplay,
  secretRequestFailureMessage,
  secretRequestPrivacyNote,
} from "./secretRequest.ts";

const confirm = { kind: "vault_write", lines: ["Create login GitHub"] } as const;

describe("secretRequestDisplay", () => {
  it("never offers the form for a request inherited from another thread", () => {
    expect(secretRequestDisplay({ secretStatus: "pending" }, "inherited")).toEqual({
      kind: "pending-elsewhere",
      label: "Waiting for an answer in the original thread",
    });
    expect(secretRequestDisplay({ secretStatus: "saved" }, "inherited")).toMatchObject({
      outcome: "saved",
    });
  });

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

describe("secretRequestPrivacyNote", () => {
  it("does not promise to hide a value that the agent's commands can read", () => {
    expect(secretRequestPrivacyNote({})).toBe("Stored securely, never shown to the agent");
    expect(secretRequestPrivacyNote({ delivery: "file" })).not.toContain("never shown");
    expect(secretRequestPrivacyNote({ confirm })).toContain("1Password");
  });
});

describe("secretRequestAnswerInput", () => {
  it("approves without a value and never sends a blank secret", () => {
    const item = { id: TurnItemId.make("turn-item:1"), threadId: ThreadId.make("thread-1") };
    expect(secretRequestAnswerInput(item, { type: "approve" })).toEqual({
      threadId: item.threadId,
      turnItemId: item.id,
      answer: { type: "approve" },
    });
    expect(secretRequestAnswerInput(item, { type: "save", secret: "  " })).toBeNull();
  });
});

describe("secretRequestFailureMessage", () => {
  it("passes through server errors but hides anything that could echo the payload", () => {
    expect(
      secretRequestFailureMessage(new SecretRequestError({ reason: "already_answered" })),
    ).toBe("This secret request was already answered.");
    expect(secretRequestFailureMessage(new Error('Expected string, got "whsec_1"'))).toBe(
      "Could not answer the request. Try again.",
    );
    expect(secretRequestFailureMessage(undefined)).toBe("Could not answer the request. Try again.");
  });
});
