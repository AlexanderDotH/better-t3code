import { OrchestratorMcpFailure } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";
import { Extensions } from "../../../extensions/Extensions.ts";
import { ThreadManagementService } from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

export const ExtensionsToolkit = Toolkit.make(
  Tool.make("t3_extension", {
    description:
      "List this chat's enabled extension tools, or call one with name, action and args. A pending result needs the person's decision in the chat. Never approve it yourself.",
    parameters: Schema.Struct({
      name: Schema.optionalKey(Schema.String),
      action: Schema.optionalKey(Schema.String),
      args: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
    }),
    success: Schema.Struct({ text: Schema.String }),
    failure: OrchestratorMcpFailure,
    failureMode: "return",
    dependencies: [Extensions, ThreadManagementService, McpInvocationContext.McpInvocationContext],
  }).annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients),
);
