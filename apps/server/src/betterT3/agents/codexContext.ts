import type { ProviderInteractionMode } from "@t3tools/contracts";
import {
  buildDeepPlanInstructions,
  type DeepPlanInstructionContext,
} from "@t3tools/provider-core/server/deepPlanInstructions";
import { T3_CODE_VAULT_TOOL_INSTRUCTIONS } from "@t3tools/provider-core/server/orchestrationInstructions";

export interface BetterT3CodexTurnTools {
  readonly vault?: boolean;
  readonly deepPlan?: DeepPlanInstructionContext;
  /** A read-only turn cannot start Codex's own subagents. */
  readonly readOnly?: boolean;
  readonly interactionMode?: ProviderInteractionMode;
}

interface CodexTools extends BetterT3CodexTurnTools {
  readonly browser: boolean;
  readonly device: boolean;
  readonly nativeSubagents?: boolean;
}

interface CodexToolsByGroup extends BetterT3CodexTurnTools {
  readonly preview: boolean;
  readonly device?: boolean;
  readonly workspace: boolean;
  readonly workspaceWrite: boolean;
  readonly coordination: boolean;
  readonly threadContext: boolean;
  readonly projectMemory: boolean;
}

const codexTools = (tools: boolean | CodexTools | CodexToolsByGroup): CodexTools => {
  if (typeof tools === "boolean") return { browser: tools, device: false };
  const { readOnly, ...available } =
    "preview" in tools
      ? { ...tools, browser: tools.preview, device: tools.device ?? false }
      : tools;
  return readOnly === true ? { ...available, nativeSubagents: false } : available;
};

const chunksUpTo = (text: string, maxBytes: number): ReadonlyArray<string> => {
  const chunks: Array<string> = [];
  let chunk = "";
  for (const character of text) {
    if (Buffer.byteLength(chunk + character, "utf8") > maxBytes) {
      chunks.push(chunk);
      chunk = "";
    }
    chunk += character;
  }
  return chunk ? [...chunks, chunk] : chunks;
};

/**
 * Adds the mode, Deep Plan and vault text to upstream's context entries. Codex keeps an entry until
 * a turn replaces it, so the Deep Plan entries are always sent, empty ones included.
 */
export const betterT3CodexContext =
  <Runtime extends object, Entry extends { readonly value: string }>(
    upstreamContext: (runtime: Runtime, tools: CodexTools) => Record<string, Entry>,
    maxValueBytes: number,
  ) =>
  (
    runtime: Runtime,
    toolsAvailable: boolean | CodexTools | CodexToolsByGroup = true,
    interactionMode: ProviderInteractionMode = (typeof toolsAvailable === "object"
      ? toolsAvailable.interactionMode
      : undefined) ?? "default",
  ): Record<string, Entry | { readonly kind: "application"; readonly value: string }> => {
    const tools = codexTools(toolsAvailable);
    const {
      t3_code_runtime: runtimeEntry,
      t3_code_tools: toolEntry,
      ...orchestration
    } = upstreamContext({ ...runtime, interactionMode }, tools);
    const deepPlan = chunksUpTo(
      buildDeepPlanInstructions(interactionMode === "chat" ? undefined : tools.deepPlan),
      maxValueBytes,
    );
    const toolText = [
      toolEntry?.value,
      tools.vault === true ? T3_CODE_VAULT_TOOL_INSTRUCTIONS : undefined,
    ]
      .filter(Boolean)
      .join("\n\n");
    return {
      ...orchestration,
      ...Object.fromEntries(
        Array.from({ length: Math.max(4, deepPlan.length) }, (_, index) => [
          index === 0
            ? "t3_code_deep_plan"
            : `t3_code_deep_plan_${String(index + 1).padStart(2, "0")}`,
          { kind: "application" as const, value: deepPlan[index] ?? "" },
        ]),
      ),
      ...(runtimeEntry === undefined ? {} : { t3_code_runtime: runtimeEntry }),
      ...(toolText ? { t3_code_tools: { kind: "application" as const, value: toolText } } : {}),
    };
  };
