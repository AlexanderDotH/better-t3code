import { answerAgentUiManual } from "@t3tools/shared/agentUiLibrary";
import * as Effect from "effect/Effect";

import * as McpToolAccess from "../../McpToolAccess.ts";
import { AgentUiToolkit } from "./tools.ts";

export const layer = McpToolAccess.toLayer(AgentUiToolkit, {
  agent_ui: McpToolAccess.reads((input) =>
    Effect.sync(() => ({ text: answerAgentUiManual(input) })),
  ),
});
