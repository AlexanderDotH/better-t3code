import type { ProviderInteractionMode } from "@t3tools/contracts";

import { buildChatModeInstructions } from "../server/chatModeInstructions.ts";
import {
  buildDeepPlanInstructions,
  type DeepPlanInstructionContext,
} from "../server/deepPlanInstructions.ts";

export interface BetterT3RuntimeContext {
  readonly deepPlan?: DeepPlanInstructionContext | null | undefined;
  readonly interactionMode?: ProviderInteractionMode | undefined;
}

/** The Deep Plan and Chat mode blocks, ready to follow the runtime block. */
export const betterT3RuntimeBlocks = (runtime: BetterT3RuntimeContext): string =>
  [
    runtime.deepPlan === undefined
      ? ""
      : buildDeepPlanInstructions(runtime.deepPlan, runtime.interactionMode),
    buildChatModeInstructions(runtime.interactionMode),
  ]
    .filter(Boolean)
    .map((block) => `\n\n${block}`)
    .join("");

export function withAgentPlanModeInstructions(prompt: string): string {
  return `<t3_plan_mode>
Plan Mode is available for this Build turn. Enter it when the user asks for an implementation plan first or when major design or rollout decisions need review before edits. Stay in Build for small, well-defined edits and when the user asks to implement an agreed plan.
Before editing, tell the user briefly why planning would help. Then call t3_enter_plan_mode. In Claude Code, load the tool with ToolSearch using select:mcp__t3-code__t3_enter_plan_mode if needed. On success, end this turn. T3 starts the planning turn in this thread. If the switch is refused and the user asked for a plan, answer with a plan using read-only actions.
</t3_plan_mode>

${prompt}`;
}
