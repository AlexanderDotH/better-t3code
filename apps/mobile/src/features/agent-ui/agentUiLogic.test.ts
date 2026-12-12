import type { ActionEvent } from "@openuidev/react-lang";
import { describe, expect, it } from "vite-plus/test";

import {
  agentUiActionContinues,
  agentUiActionTarget,
  agentUiContinueMessage,
  createAgentUiStateStore,
  createBuildUpRegistry,
} from "./agentUiLogic";

const event = (overrides: Partial<ActionEvent>): ActionEvent =>
  ({
    type: "continue_conversation",
    params: {},
    humanFriendlyMessage: "",
    ...overrides,
  }) as ActionEvent;

describe("agent UI actions", () => {
  it("sends the button text, its context and the form values", () => {
    expect(
      agentUiContinueMessage(
        event({
          humanFriendlyMessage: " Book it ",
          params: { context: { day: "Mon" } },
          formName: "trip",
          formState: { trip: { city: { value: "Berlin" }, nights: 2 } },
        }),
      ),
    ).toBe('Book it\n\n{"day":"Mon"}\n\n{"city":"Berlin","nights":2}');
  });

  it("routes only continue and web links out of the renderer", () => {
    expect(agentUiActionTarget(event({}))).toEqual({ kind: "continue" });
    expect(
      agentUiActionTarget(event({ type: "open_url", params: { url: "https://a.dev" } })),
    ).toEqual({ kind: "open", url: "https://a.dev" });
    expect(
      agentUiActionTarget(event({ type: "open_url", params: { url: "javascript:alert(1)" } })),
    ).toBeNull();
    expect(agentUiActionTarget(event({ type: "set" as ActionEvent["type"] }))).toBeNull();
    expect(agentUiActionTarget({ type: "OpenThread", params: { threadId: " t-1 " } })).toEqual({
      kind: "thread",
      threadId: "t-1",
    });
    expect(agentUiActionTarget({ type: "OpenThread", params: {} })).toBeNull();
  });

  it("treats a button as talking to the agent unless its plan has no continue step", () => {
    expect(agentUiActionContinues(undefined)).toBe(true);
    expect(agentUiActionContinues({ steps: [{ type: "continue_conversation" }] })).toBe(true);
    expect(agentUiActionContinues({ steps: [{ type: "open_url" }, { type: "set" }] })).toBe(false);
  });
});

describe("agent UI build-up", () => {
  it("animates each element once, only while its block is live", () => {
    const registry = createBuildUpRegistry();
    expect(registry.beginMount("b")).toBe(false);
    expect(registry.claim("b", "root", true)).toBe(true);
    expect(registry.claim("b", undefined, true)).toBe(true);
    registry.endMount("b");
    // Re-render or re-parse of a named element.
    expect(registry.claim("b", "root", true)).toBe(false);
    // A new element in a later chunk.
    expect(registry.claim("b", "form", true)).toBe(true);
    // History: the block is not live.
    expect(registry.claim("b", "late", false)).toBe(false);
  });

  it("shows a remounted block as it was, and animates only what arrives after", () => {
    const registry = createBuildUpRegistry();
    registry.beginMount("b");
    registry.claim("b", "root", true);
    registry.endMount("b");
    // List recycling or Show UI mounts the block again.
    expect(registry.beginMount("b")).toBe(true);
    expect(registry.claim("b", "root", true)).toBe(false);
    expect(registry.claim("b", undefined, true)).toBe(false);
    registry.endMount("b");
    expect(registry.claim("b", undefined, true)).toBe(true);
  });

  it("does nothing for a block it does not know", () => {
    expect(createBuildUpRegistry().claim("missing", "root", true)).toBe(false);
  });
});

describe("agent UI state store", () => {
  it("keeps the most recently written blocks", () => {
    const store = createAgentUiStateStore(2);
    store.write("a", { $x: 1 });
    store.write("b", { $x: 2 });
    store.write("a", { $x: 3 });
    store.write("c", { $x: 4 });
    expect(store.read("a")).toEqual({ $x: 3 });
    expect(store.read("b")).toBeUndefined();
    expect(store.read("c")).toEqual({ $x: 4 });
  });
});
