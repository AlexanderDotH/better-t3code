import * as Contracts from "@t3tools/contracts";
import type { DeepPlanInstructionContext } from "@t3tools/provider-core/server/deepPlanInstructions";
import { withAgentPlanModeInstructions } from "@t3tools/provider-core/server/runtimeInstructions";
import { AGENT_UI_MANUAL_ACTIONS, answerAgentUiManual } from "@t3tools/shared/agentUiLibrary";
import * as Schema from "effect/Schema";

import * as McpInvocationContext from "../../apps/server/src/mcp/McpInvocationContext.ts";
import { AgentUiToolkit } from "../../apps/server/src/mcp/toolkits/agent-ui/tools.ts";
import {
  isDeepPlanToolForPhase,
  isDeepPlanToolName,
} from "../../apps/server/src/mcp/toolkits/deep-plan/toolNames.ts";
import { DeepPlanToolkit } from "../../apps/server/src/mcp/toolkits/deep-plan/tools.ts";
import { ExtensionsToolkit } from "../../apps/server/src/mcp/toolkits/extensions/tools.ts";
import { ProjectKnowledgeToolkit } from "../../apps/server/src/mcp/toolkits/project-knowledge/tools.ts";
import { ProjectMemoryToolkit } from "../../apps/server/src/mcp/toolkits/project-memory/tools.ts";
import { VaultToolkit } from "../../apps/server/src/mcp/toolkits/vault/tools.ts";
import {
  WorkspaceEditToolkit,
  WorkspaceToolkit,
} from "../../apps/server/src/mcp/toolkits/workspace/tools.ts";
import { projectKnowledgeAgentHint } from "../../apps/server/src/projectKnowledge/ProjectKnowledgeAgentHint.ts";
import { applyAgentEnhancementsToProviderInput } from "../../apps/server/src/provider/enhancements/AgentPromptPolicy.ts";

export const betterT3WorldFields = {
  vault: Schema.optional(Schema.Struct({ items: Schema.Array(Contracts.OnePasswordItemSummary) })),
};

export const betterT3SetupFields = {
  agentUi: Schema.optional(Schema.Boolean),
  /** The prompt is a spoken voice-mode turn: T3 puts its voice policy and this model table ahead. */
  voiceMode: Schema.optional(
    Schema.Struct({ ranking: Schema.NullOr(Contracts.VoiceModelRanking) }),
  ),
  allowAgentPlanMode: Schema.optional(Schema.Boolean),
  deepPlan: Schema.optional(
    Schema.Struct({
      phase: Schema.Literals(["planning", "execution", "review"]),
      readOnly: Schema.optional(Schema.Boolean),
    }),
  ),
  /**
   * Project knowledge is on: T3 puts its hint ahead of the thread's first prompt. `notes` are
   * the notes saved so far; `canSaveNotes: false` is a project whose memory refuses agent writes.
   */
  projectKnowledge: Schema.optional(
    Schema.Struct({
      notes: Schema.optional(
        Schema.Array(Schema.Struct({ key: Schema.String, paths: Schema.Array(Schema.String) })),
      ),
      canSaveNotes: Schema.optional(Schema.Boolean),
    }),
  ),
};

type BetterT3World = Schema.Struct.Type<typeof betterT3WorldFields>;
type BetterT3Setup = Schema.Struct.Type<typeof betterT3SetupFields> & {
  readonly world?: BetterT3World | undefined;
};

/** The capabilities of a thread that decide which of these tools and texts it gets. */
export interface BetterT3Thread {
  readonly agentUi?: boolean;
  readonly vault?: boolean;
  readonly deepPlan?: DeepPlanInstructionContext | undefined;
  readonly allowAgentPlanMode?: boolean;
}

export const betterT3Thread = ({
  world,
  agentUi,
  allowAgentPlanMode,
  deepPlan,
}: BetterT3Setup): BetterT3Thread => ({
  ...(world?.vault === undefined ? {} : { vault: true }),
  ...(agentUi === undefined ? {} : { agentUi }),
  ...(allowAgentPlanMode === undefined ? {} : { allowAgentPlanMode }),
  ...(deepPlan === undefined ? {} : { deepPlan }),
});

/** Tells threads with different tools or texts apart; empty when nothing here applies. */
export function betterT3BaseKey(setup: BetterT3Setup) {
  const thread = betterT3Thread(setup);
  return Object.keys(thread).length === 0 ? "" : `:${JSON.stringify(thread)}`;
}

const workspaceToolkits = [WorkspaceToolkit, WorkspaceEditToolkit];

export const BETTER_T3_TOOLKITS = [
  DeepPlanToolkit,
  ExtensionsToolkit,
  AgentUiToolkit,
  VaultToolkit,
  ...workspaceToolkits,
  ProjectKnowledgeToolkit,
  ProjectMemoryToolkit,
];

export function withBetterT3Tools<Options, Listed extends { readonly name: string }>(
  visible: (options: Options) => ReadonlyArray<Listed>,
  names: {
    readonly prefix: string;
    readonly enabledWhen: (predicate: () => boolean) => ReadonlySet<string>;
  },
) {
  const vaultTools = names.enabledWhen(McpInvocationContext.hasVaultCapability);
  const planEntryTools = names.enabledWhen(McpInvocationContext.hasPlanModeCaller);
  const workspaceTools = new Set(
    workspaceToolkits.flatMap((toolkit) =>
      Object.keys(toolkit.tools).map((name) => `${names.prefix}${name}`),
    ),
  );
  return (options: BetterT3Thread & Options): ReadonlyArray<Listed> =>
    visible(options).filter(
      ({ name }) =>
        (options.vault === true || !vaultTools.has(name)) &&
        (options.allowAgentPlanMode === true || !planEntryTools.has(name)) &&
        (!isDeepPlanToolName(name) ||
          (options.deepPlan !== undefined &&
            isDeepPlanToolForPhase(options.deepPlan.phase, name))) &&
        (options.deepPlan !== undefined || !workspaceTools.has(name)),
    );
}

export const betterT3QueryInput = ({ vault, deepPlan }: BetterT3Thread) => ({
  vaultToolsAvailable: vault === true,
  ...(deepPlan === undefined ? {} : { deepPlan }),
});

export const betterT3SystemAppend = (append: string, thread: BetterT3Thread) =>
  thread.allowAgentPlanMode === true ? withAgentPlanModeInstructions(append) : append;

export const betterT3CodexTools = ({ vault, deepPlan }: BetterT3Thread) => ({
  vault: vault === true,
  ...(deepPlan === undefined ? {} : { deepPlan }),
});

export const betterT3CodexContext = (thread: BetterT3Thread) =>
  thread.allowAgentPlanMode === true ? [withAgentPlanModeInstructions("")] : [];

const ARTIFACT_TOOL = "mcp__claude-artifacts__create";
const text = (description: string) => ({ type: "string", description });
export const BETTER_T3_NATIVE_SCHEMAS = {
  [ARTIFACT_TOOL]: {
    description:
      "Create a private Claude Artifact app with rich HTML or React, a persistent database, files, and AI actions. Returns its hosted link.",
    input_schema: {
      type: "object",
      properties: { title: text("App title"), code: text("App code") },
      required: ["title", "code"],
    },
  },
};

/** An Agent UI case also offers the harness's own artifact tool, so the agent has to choose. */
export const betterT3NativeTools = (thread: BetterT3Thread, deferred: ReadonlyArray<string>) =>
  thread.agentUi && !deferred.includes(ARTIFACT_TOOL) ? [ARTIFACT_TOOL] : [];

export function betterT3Prompt(prompt: string, setup: BetterT3Setup, codex: boolean) {
  const { voiceMode } = setup;
  if (!voiceMode && !setup.agentUi) return prompt;
  const { providerInput } = applyAgentEnhancementsToProviderInput({
    providerInput: prompt,
    ...(voiceMode
      ? { visualizationsEnabled: false, voiceMode }
      : { visualizationsEnabled: true, agentUiEnabled: true }),
    toolReach: codex ? "t3-mcp" : "claude-tool-search",
  });
  return providerInput ?? prompt;
}

/** T3 sends the hint to a root agent, with a conversation's first prompt only. */
export const withBetterT3Knowledge = (prompt: string, setup: BetterT3Setup, first: boolean) =>
  setup.projectKnowledge === undefined || !first
    ? prompt
    : `${projectKnowledgeAgentHint({
        notes: setup.projectKnowledge.notes ?? [],
        canSaveNotes: setup.projectKnowledge.canSaveNotes ?? true,
      })}\n\n${prompt}`;

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const valueText = (value: unknown) =>
  typeof value === "string" ? value : (JSON.stringify(value) ?? "");

type VaultItem = NonNullable<BetterT3World["vault"]>["items"][number];

function searchVault(
  vaultItems: ReadonlyArray<VaultItem>,
  input: Readonly<Record<string, unknown>>,
) {
  // Loose on purpose: a strict match would grade the eval's search, not the agent.
  const words = valueText(input.query ?? "")
    .toLowerCase()
    .split(/\W+/)
    .filter(Boolean);
  const found = vaultItems.filter((item) => {
    const searched = [item.title, item.username ?? "", item.vaultName, ...item.urls, ...item.tags]
      .join(" ")
      .toLowerCase();
    return (
      (input.vault === undefined ||
        [item.vaultId, item.vaultName].includes(valueText(input.vault))) &&
      (words.length === 0 || words.some((word) => searched.includes(word)))
    );
  });
  const limit = typeof input.limit === "number" ? input.limit : 20;
  // T3's list names no fields until an item's values were used.
  return {
    items: found
      .slice(0, limit)
      .map(({ fields: _fields, hasPassword: _hasPassword, hasOtp: _hasOtp, ...item }) => item),
    total: found.length,
  };
}

function useVault(
  vaultItems: ReadonlyArray<VaultItem>,
  input: Readonly<Record<string, unknown>>,
  cwd: string,
) {
  const home = /^\/(?:home|Users)\/[^/]+/.exec(cwd)?.[0] ?? "/home/user";
  const requested = Array.isArray(input.items) ? input.items.filter(isRecord) : [];
  const results = requested.map((entry, index) => {
    const itemId = valueText(entry.itemId);
    const item = vaultItems.find(({ id }) => id === itemId);
    const itemTitle = item?.title ?? "Item";
    const fieldLabel =
      (
        item?.fields?.find(({ id }) => id === entry.fieldId) ??
        (input.action === "file" && item?.category === "SECURE_NOTE"
          ? item.fields?.find(({ purpose, id }) => purpose === "NOTES" || id === "notesPlain")
          : undefined) ??
        item?.fields?.find(({ purpose }) => purpose === "PASSWORD")
      )?.label ?? "password";
    return input.action === "prepare"
      ? {
          action: "prepare",
          itemId,
          itemTitle,
          fields: item?.fields ?? [],
          ...(item?.category === "SECURE_NOTE" && item.fields?.length === 0
            ? { warning: Contracts.EMPTY_SECURE_NOTE_WARNING }
            : {}),
        }
      : input.action === "file"
        ? {
            action: "file",
            itemId,
            file: `${home}/.t3/userdata/secrets/vault-files/0b7e4d2c91f84a6e8c3d5f1a2b9e7c4${index}`,
            itemTitle,
            fieldLabel,
            expiresInSeconds: 600,
          }
        : input.action === "fill"
          ? { action: "fill", itemId, itemTitle, fieldLabel }
          : { action: "otp", itemId, code: "804211", expiresInSeconds: 19, itemTitle };
  });
  return { results };
}

/** A believable T3 result for one of these tools, or undefined for any other. */
export function betterT3Default(
  sample: {
    readonly testCase: { readonly setup: BetterT3Setup };
    readonly base: { readonly environment: { readonly cwd: string } };
  },
  name: string,
  input: Readonly<Record<string, unknown>>,
) {
  const vaultItems = sample.testCase.setup.world?.vault?.items ?? [];
  switch (name) {
    case "t3_vault_search":
      return searchVault(vaultItems, input);
    case "t3_vault_use":
      return useVault(vaultItems, input, sample.base.environment.cwd);
    case "t3_vault_change":
      return input.action === "refresh"
        ? { status: "done", itemCount: vaultItems.length }
        : { status: "done" };
    case "agent_ui": {
      const action = AGENT_UI_MANUAL_ACTIONS.find((entry) => entry === input.action);
      if (!action) return { text: "Unknown agent_ui action" };
      return {
        text: answerAgentUiManual({
          action,
          document: typeof input.document === "string" ? input.document : undefined,
        }),
      };
    }
    default:
      return undefined;
  }
}
