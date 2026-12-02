import { CommandId } from "@t3tools/contracts";

import type { McpInvocationScope } from "./McpInvocationContext.ts";

export function stablePart(value: string): string {
  return encodeURIComponent(value);
}

/** Retrying an MCP call with the same request key dispatches the same command. */
export function stableCommandId(input: {
  readonly scope: Pick<McpInvocationScope, "requestNamespace">;
  readonly requestKey: string;
  readonly operation: string;
  readonly index?: number;
}): CommandId {
  return CommandId.make(
    [
      "command",
      "mcp",
      stablePart(input.scope.requestNamespace),
      stablePart(input.operation),
      stablePart(input.requestKey),
      ...(input.index === undefined ? [] : [String(input.index)]),
    ].join(":"),
  );
}
