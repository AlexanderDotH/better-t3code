import {
  buildDeepPlanInstructions,
  type DeepPlanInstructionContext,
} from "./deepPlanInstructions.ts";
import { buildChatModeInstructions } from "./chatModeInstructions.ts";
import type { ProviderInteractionMode } from "@t3tools/contracts";
/** Session-invariant; harnesses with a native system-prompt append can carry it once per session. */
export const PULL_REQUEST_LINKING_INSTRUCTIONS = `<pull_request_linking>
Link each PR you create, take over, or push to: link_pull_request, or link_pull_requests for several, full URL, every stack layer, as your next call. Host tools do not link for you. If linking fails, say so. Skip PRs you only read or review, and PRs named only as background. Call watch_pull_request when asked to monitor or babysit, or when work you were asked to do, such as a merge, still waits on checks or reviews, even after an earlier unwatch. Finish any needed branch update and push first, then watch and end your turn. Otherwise act now or hand back. Delegated children never watch, even if the brief says babysit. After PR work, a child's last line is: PR <full URL>, head <SHA>, checks and reviews <state>. Links and watches persist across pushes. For PR waits, no sleep, loops, gh --watch, Monitor or ScheduleWakeup. Before handback, call unwatch_pull_request on any PR you watch.
</pull_request_linking>`;

/** Omit model and effort when the harness manages them dynamically. */
export function buildRuntimeInstructions(runtime: {
  readonly harness: string;
  readonly deepPlan?: DeepPlanInstructionContext | null;
  readonly interactionMode?: ProviderInteractionMode;
  readonly model?: string | undefined;
  readonly modelName?: string | undefined;
  readonly reasoningEffort?: string | undefined;
  /** False when the session's system prompt already carries the linking instructions. */
  readonly pullRequestLinking?: boolean;
}): string {
  const harness = toSingleLine(runtime.harness);
  const model = toSingleLine(runtime.model ?? "");
  const modelName = toSingleLine(runtime.modelName ?? "");
  const effort = toSingleLine(runtime.reasoningEffort ?? "");
  const modelLabel =
    modelName && modelName !== model ? `${modelName} (model slug: ${model})` : model;
  const modelInfo = model && model !== "auto" && model !== "default" ? `, as ${modelLabel}` : "";
  const effortInfo = effort ? ` with ${effort} reasoning effort` : "";
  const runtimeInfo = `<runtime_info>In case you're asked: you are running in T3 Code through the ${harness} harness${modelInfo}${effortInfo}. No need to mention this otherwise. You can embed images, video, and audio in your response using Markdown image syntax with absolute file paths. Link any other file you produce using its absolute path so the user can open it in T3 Code's files viewer.</runtime_info>`;
  return [
    runtimeInfo,
    runtime.pullRequestLinking === false ? "" : PULL_REQUEST_LINKING_INSTRUCTIONS,
    runtime.deepPlan === undefined
      ? ""
      : buildDeepPlanInstructions(runtime.deepPlan, runtime.interactionMode),
    buildChatModeInstructions(runtime.interactionMode),
  ]
    .filter(Boolean)
    .join("\n\n");
}

export function withAgentPlanModeInstructions(prompt: string): string {
  return `<t3_plan_mode>
Plan Mode is available for this Build turn. Enter it when the user asks for an implementation plan first or when major design or rollout decisions need review before edits. Stay in Build for small, well-defined edits and when the user asks to implement an agreed plan.
Before editing, tell the user briefly why planning would help. Then call t3_enter_plan_mode. In Claude Code, load the tool with ToolSearch using select:mcp__t3-code__t3_enter_plan_mode if needed. On success, end this turn. T3 starts the planning turn in this thread. If the switch is refused and the user asked for a plan, answer with a plan using read-only actions.
</t3_plan_mode>

${prompt}`;
}

function toSingleLine(value: string): string {
  return value.replaceAll(/\s+/g, " ").trim();
}
