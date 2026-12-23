import { assert, it } from "@effect/vitest";

import { type AcpPermissionDisposition, acpPermissionDisposition } from "../server/clientPolicy.ts";
import { withBetterT3ChatRule } from "./turnPolicies.ts";

it("lets a provider's own rule narrow the answer in Chat but never widen it", () => {
  const answer = (
    interactionMode: "chat" | "default",
    kind: "read" | "edit",
    own: AcpPermissionDisposition,
  ) => {
    const ownRule: typeof acpPermissionDisposition = () => own;
    const { flavor } = withBetterT3ChatRule(
      { flavor: { permissionDisposition: ownRule } },
      acpPermissionDisposition,
    );
    return flavor.permissionDisposition(
      { interactionMode, runtimeMode: "approval-required", cwd: "/repo" },
      { sessionId: "session", toolCall: { toolCallId: "tool", kind }, options: [] },
    );
  };
  assert.equal(answer("chat", "edit", "allow"), "deny");
  assert.equal(answer("chat", "edit", "ask"), "deny");
  // Kiro asks before a read that it could only approve for the whole workspace.
  assert.equal(answer("chat", "read", "ask"), "ask");
  assert.equal(answer("default", "edit", "allow"), "allow");
});
