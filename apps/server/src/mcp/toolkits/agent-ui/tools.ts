import { OrchestratorMcpFailure } from "@t3tools/contracts";
import { AGENT_UI_MANUAL_ACTIONS, AGENT_UI_TOOL_NAME } from "@t3tools/shared/agentUiLibrary";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as McpInvocationContext from "../../McpInvocationContext.ts";

const AgentUiTool = Tool.make(AGENT_UI_TOOL_NAME, {
  description:
    "Create generative apps in T3 chat. Use apps for the savable openui-app format, help for interactive openui blocks, and validate for the block body.",
  parameters: Schema.Struct({
    action: Schema.Literals(AGENT_UI_MANUAL_ACTIONS),
    document: Schema.optional(
      Schema.String.check(Schema.isMaxLength(64_000)).annotate({
        description:
          "OpenUI body without code fences. For apps include the name, other headers and --- line.",
      }),
    ),
  }),
  success: Schema.Struct({ text: Schema.String }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
})
  .annotate(Tool.Title, "Agent UI manual")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const AgentUiToolkit = Toolkit.make(AgentUiTool);
