import * as Schema from "effect/Schema";
import { TrimmedNonEmptyString } from "../baseSchemas.ts";
import { McpServerId } from "../mcp.ts";
import { ProviderDriverKind, ProviderInstanceId } from "../providerInstance.ts";
import { McpServerName } from "../agentTools.ts";

export const McpProviderSelection = Schema.Array(ProviderInstanceId).check(Schema.isMinLength(1));

export const AdoptMcpServerInput = Schema.Struct({
  source: Schema.Union([
    Schema.Struct({
      kind: Schema.Literal("file"),
      driver: ProviderDriverKind,
      file: TrimmedNonEmptyString,
      project: Schema.optionalKey(TrimmedNonEmptyString),
      name: TrimmedNonEmptyString,
    }),
    Schema.Struct({
      kind: Schema.Literal("legacy"),
      id: McpServerId,
      copy: Schema.optionalKey(Schema.Literals(["duplicate", "override"])),
    }),
    Schema.Struct({ kind: Schema.Literal("saved"), name: McpServerName, override: Schema.Boolean }),
  ]),
  name: McpServerName,
  providers: Schema.optionalKey(McpProviderSelection),
});
export type AdoptMcpServerInput = typeof AdoptMcpServerInput.Type;

export const AdoptMcpServerResult = Schema.Struct({ name: McpServerName });
export type AdoptMcpServerResult = typeof AdoptMcpServerResult.Type;
