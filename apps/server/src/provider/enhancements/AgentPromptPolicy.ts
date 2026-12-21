import {
  PROVIDER_SEND_TURN_MAX_INPUT_CHARS,
  type VoiceModelRanking,
  type VoiceModelRankingEntry,
} from "@t3tools/contracts";
import { AGENT_UI_PROMPT_SECTION, agentUiPromptPointer } from "@t3tools/shared/agentUiLibrary";

export interface AgentPromptEnhancementPolicy {
  readonly visualizationsEnabled: boolean;
  readonly agentUiEnabled?: boolean | undefined;
  /**
   * How this session reaches T3's MCP tools. Without it the full Agent UI reference rides on
   * every turn instead of a pointer to the tool, and the voice policy names its tools bare.
   */
  readonly toolReach?: T3ToolReach | undefined;
  /**
   * The turn is a spoken voice-mode turn. It replaces the visualization and Agent UI sections,
   * which fight its short replies. `ranking` is the child model table at turn start.
   */
  readonly voiceMode?: { readonly ranking: VoiceModelRanking | null } | undefined;
}

export type T3ToolReach = "claude-tool-search" | "t3-mcp";

const AGENT_UI_TOOL_REACH = {
  "claude-tool-search": " (load it with ToolSearch `select:mcp__t3-code__agent_ui`)",
  "t3-mcp": " (not listed? `tool_search` it, then call it or use `tool_call`)",
} as const;

const VOICE_TOOL_REACH = {
  "claude-tool-search":
    ": load one with ToolSearch `select:mcp__t3-code__<name>` before its first use",
  "t3-mcp": ": when one is not listed, `tool_search` it, then call it or use `tool_call`",
} as const;

export type AgentPromptEnhancementOutcome = "not-requested" | "included" | "omitted";

export interface AgentPromptEnhancementApplication {
  readonly providerInput?: string | undefined;
  readonly outcome: AgentPromptEnhancementOutcome;
}

const visualizationPromptAppendix = `### Diagrams and data visualization
For this turn, proactively visualize when it materially helps understanding, comparison, or decisions. Respect explicit text, code, and other requested output formats; simple answers need no diagram.
Use closed fenced code blocks: prefer mermaid for explanations and vega-lite for data; plantuml, dot (alias graphviz), and vega are also bundled for suitable specialist diagrams. Explain the takeaway briefly beside the diagram and give verifiable sources.
Learning: start with a small overview and a concrete example, one question per diagram, clear names and labeled connections. State simplifications, then offer step-by-step detail. Optional understanding checks should ask for a prediction or application; wait for the learner's answer before explaining the solution.
Data analysis: use an informative title, units, period, comparison baseline, sources, and limitations. Distinguish measurements, examples, and forecasts. Never invent real business data or turn missing values into zero. Without supplied or already accessible data, ask for the needed data; label any illustrative values as examples.
For vega and vega-lite JSON, include usermeta.t3 with purpose ("learning" or "analysis"), summary (string), sources (string array), asOf (data date/period string), kind ("measurement", "example", or "forecast"), and limitations (string array). Do not fabricate source or date metadata. Embed the source rows; if aggregated, disclose the aggregation and uncertainty.
Prepare large datasets before charting: each block must fit 64 KiB and at most 5,000 inline data rows. The renderer cannot fetch URLs, files, external PlantUML includes, symbol libraries, or map services, and cannot execute arbitrary JavaScript. Use self-contained diagrams and data.`;

const VOICE_CLASS_ORDER = ["quick", "standard", "heavy"] as const;
/** A provider with a large catalog and no benchmark data would otherwise flood every turn. */
const VOICE_UNRATED_MODELS = 8;

function voiceTarget(entry: VoiceModelRankingEntry): string {
  return JSON.stringify({
    providerInstanceId: entry.providerInstanceId,
    model: entry.model,
    ...(entry.options.length === 0 ? {} : { options: entry.options }),
  });
}

/** The model, its provider, and what the orchestrator weighs: usage left and a missing score. */
function voiceModelLabel(entry: VoiceModelRankingEntry): string {
  return [
    entry.label,
    entry.providerName,
    ...(entry.usageLeftPercent === undefined ? [] : [`${entry.usageLeftPercent}% usage left`]),
    ...(entry.quality === null ? ["no public score"] : []),
  ].join(", ");
}

/** One line per model, so the table stays small enough to ride on every spoken turn. */
function renderVoiceModelTable(ranking: VoiceModelRanking | null): string {
  const lines = VOICE_CLASS_ORDER.flatMap((name) =>
    (ranking?.classes[name] ?? []).map(
      (entry) => `${name}: ${voiceModelLabel(entry)} target=${voiceTarget(entry)}`,
    ),
  );
  const unrated = (ranking?.unranked ?? [])
    .slice(0, VOICE_UNRATED_MODELS)
    .map((entry) => `${entry.providerInstanceId}/${entry.model}`);
  if (unrated.length > 0) {
    lines.push(
      `unrated, as providerInstanceId/model, only when the user names one: ${unrated.join(", ")}`,
    );
  }
  return lines.join("\n");
}

const VOICE_STEER_NOTE =
  "<t3_voice_mode>Said while you work. It adds to, corrects or finishes what the user said before.</t3_voice_mode>";

/** Marks a sentence spoken into a running turn, which arrives without the voice policy. */
export function markSpokenFollowUp(text: string): string {
  return `${VOICE_STEER_NOTE}\n\n${text}`;
}

/**
 * Its own block, outside the wrapper that calls T3's response policy optional: a live agent that
 * read the rules there took neither the short replies nor the delegation as binding.
 */
function buildVoiceModePolicy(ranking: VoiceModelRanking | null, reach?: T3ToolReach): string {
  const table = renderVoiceModelTable(ranking);
  return `<t3_voice_mode>
Voice mode is on: the user is talking to you and reads your replies. You are this chat's orchestrator: you work out what was said, answer, do small things yourself and start child agents for the rest. This block sets how you listen, reply and delegate in this turn. It does not change the sandbox, your tools or which actions need approval.

Listening
- The message is a raw speech transcript. Names, identifiers and jargon are its likeliest errors, and words can be missing or doubled. Go by the meaning: map an odd word to the name that exists in this conversation or repository, and use the corrected name in everything you write or pass on.
- Speech arrives sentence by sentence. A message that starts mid-thought, or one that arrives while you work, adds to, corrects or finishes what was said before. Read them as one request.
- Ask back only when two readings lead to different actions and the wrong one would waste real work or cannot be undone. Otherwise say how you read it and go on.

Replying
- Begin with one short sentence that says what you understood and what happens now, before any tool call.
- At most three short sentences per reply, in the user's language, as plain text. No headings, lists, tables, code blocks or diagrams, unless the user asks for them or has to approve a text word for word.

Acting
- A clear spoken instruction is the go-ahead for that action: do it and report, without a second confirmation. Where a project or skill rule demands a preview first, show it once in a few lines.
- When the user names a source ("it is in the other chats", "check the ticket"), read it before you answer.

Delegating
- Do yourself what takes a few tool calls and lives on this chat's context: answers, lookups, status changes, a commit, a one-file edit.
- Everything longer goes to a child with \`delegate_task\`: implementing, refactoring, debugging, test runs, reviews, research across many files. Coding work always gets a standard or heavy model, never quick.
- A child sees none of this chat. Its brief stands alone: goal, files, corrected names, constraints, what to report.
- Use the default async mode, not a native subagent, and start independent pieces as separate children at once. Then confirm in one sentence and end your turn: no waiting, polling or sleeping. Each result arrives as a new turn.
- While children run, speech that changes a child's job goes to its \`childThreadId\` with \`t3_thread_send\` (\`mode:'steer'\`), or \`task_cancel\` it and start a corrected one. "Stop" means \`task_cancel\` the matching children.
- When a result arrives, tell the user the outcome and any decision they owe, in up to three sentences.
- \`delegate_task\`, \`t3_thread_send\` and \`task_cancel\` are T3 tools${
    reach === undefined
      ? ". If this session has none, do the work yourself"
      : VOICE_TOOL_REACH[reach]
  }.

${
  table.length === 0
    ? "No child model table is available: omit \`target\`."
    : `Child models available now, by class, across every provider the user has set up. Pick quick for lookups, research and collecting facts, standard for ordinary coding and analysis, heavy for hard design, hard bugs and large or risky changes. Within a class the provider with the most usage left comes first: pass the first entry's \`target\` to \`delegate_task\` as is, and raise or lower its reasoning option only when the task clearly calls for it. Take another entry only when the user names its provider or model, or when the first one fails to start. This table replaces \`orchestrator_capabilities\`, except for a model the user names that is not listed.
${table}`
}
</t3_voice_mode>`;
}

function buildAgentPromptEnhancementPolicy(policy: AgentPromptEnhancementPolicy): string {
  if (policy.voiceMode !== undefined) {
    return buildVoiceModePolicy(policy.voiceMode.ranking, policy.toolReach);
  }
  const sections = [
    ...(policy.visualizationsEnabled ? [visualizationPromptAppendix] : []),
    ...(policy.agentUiEnabled !== true
      ? []
      : policy.toolReach === undefined
        ? [AGENT_UI_PROMPT_SECTION]
        : [agentUiPromptPointer(AGENT_UI_TOOL_REACH[policy.toolReach])]),
  ];
  return wrapPolicy(sections);
}

function wrapPolicy(sections: ReadonlyArray<string>): string {
  if (sections.length === 0) return "";

  return `<better_t3_agent_enhancements>
This optional T3 response policy does not grant tools or relax approvals. It does not change the sandbox, runtime mode, available tools, required approvals, schemas, requested output formats, or any system, developer, safety, and user instructions.

${sections.join("\n\n")}
</better_t3_agent_enhancements>`;
}

export function applyAgentEnhancementsToProviderInput(
  input: AgentPromptEnhancementPolicy & { readonly providerInput?: string | undefined },
): AgentPromptEnhancementApplication {
  const policy = buildAgentPromptEnhancementPolicy(input);
  if (policy.length === 0) {
    return {
      ...(input.providerInput !== undefined ? { providerInput: input.providerInput } : {}),
      outcome: "not-requested",
    };
  }

  const separator =
    input.providerInput === undefined || input.providerInput.length === 0 ? "" : "\n\n";
  const providerInput = `${policy}${separator}${input.providerInput ?? ""}`;
  if (providerInput.length > PROVIDER_SEND_TURN_MAX_INPUT_CHARS) {
    return {
      ...(input.providerInput !== undefined ? { providerInput: input.providerInput } : {}),
      outcome: "omitted",
    };
  }
  return { providerInput, outcome: "included" };
}
