import { PROVIDER_SEND_TURN_MAX_INPUT_CHARS, ProviderInstanceId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  applyAgentEnhancementsToProviderInput,
  buildEnabledSkillPromptAppendix,
  injectBundledSkillPrompts,
  SECTION_ENTRY_PRINT_LAYOUT_SKILL_ID,
} from "./index.ts";
import { markSpokenFollowUp } from "./AgentPromptPolicy.ts";

describe("provider prompt enhancements", () => {
  const visualizationsOnly = { visualizationsEnabled: true };

  it("adds learning and analysis guidance without replacing the user's request", () => {
    const original = "Explain an API request, then compare the supplied monthly totals.";
    const out = applyAgentEnhancementsToProviderInput({
      ...visualizationsOnly,
      providerInput: original,
    });

    expect(out.outcome).toBe("included");
    expect(out.providerInput?.endsWith(original)).toBe(true);
    expect(out.providerInput).toContain("wait for the learner's answer");
    expect(out.providerInput).toContain("Never invent real business data");
    expect(out.providerInput).toContain("simple answers need no diagram");
    expect(out.providerInput).toContain("Respect explicit text, code");
    expect(out.providerInput).toContain("usermeta.t3");
    expect(out.providerInput).toContain('kind ("measurement", "example", or "forecast")');
    expect(out.providerInput).toContain("at most 5,000 inline data rows");
  });

  it.each([undefined, "", "  preserve these bytes\nincluding the final newline\n"])(
    "preserves the next turn when visualization encouragement is disabled: %j",
    (providerInput) => {
      const enabled = applyAgentEnhancementsToProviderInput({
        ...visualizationsOnly,
        providerInput,
      });
      expect(enabled.outcome).toBe("included");

      const disabled = applyAgentEnhancementsToProviderInput({
        ...visualizationsOnly,
        visualizationsEnabled: false,
        providerInput,
      });
      expect(disabled).toEqual({
        ...(providerInput !== undefined ? { providerInput } : {}),
        outcome: "not-requested",
      });
    },
  );

  it("adds the Agent UI section on its own switch", () => {
    const out = applyAgentEnhancementsToProviderInput({
      visualizationsEnabled: false,
      agentUiEnabled: true,
      providerInput: "Plan my week.",
    }).providerInput!;
    expect(out).toContain("### Agent UI");
    expect(out).toContain("Form(name: string, fields: any[], buttons: any[])");
    expect(out).not.toContain("### Diagrams and data visualization");
    expect(out.endsWith("Plan my week.")).toBe(true);
  });

  it("points sessions that reach T3 tools to agent_ui instead of inlining the reference", () => {
    for (const [toolReach, reach] of [
      ["claude-tool-search", "select:mcp__t3-code__agent_ui"],
      ["t3-mcp", "tool_search"],
    ] as const) {
      const out = applyAgentEnhancementsToProviderInput({
        visualizationsEnabled: false,
        agentUiEnabled: true,
        toolReach,
      }).providerInput!;
      expect(out).toContain('call T3 tool `agent_ui` with action "help"');
      expect(out).toContain(reach);
      expect(out).not.toContain("Form(name: string");
    }
  });

  it("omits visualization guidance at the input limit without truncating any user bytes", () => {
    const policy = applyAgentEnhancementsToProviderInput(visualizationsOnly).providerInput!;
    const original = "u".repeat(PROVIDER_SEND_TURN_MAX_INPUT_CHARS - policy.length - 2);
    const included = applyAgentEnhancementsToProviderInput({
      ...visualizationsOnly,
      providerInput: original,
    });
    expect(included.outcome).toBe("included");
    expect(included.providerInput).toHaveLength(PROVIDER_SEND_TURN_MAX_INPUT_CHARS);
    expect(included.providerInput?.endsWith(original)).toBe(true);

    expect(
      applyAgentEnhancementsToProviderInput({
        ...visualizationsOnly,
        providerInput: `${original}x`,
      }),
    ).toEqual({ providerInput: `${original}x`, outcome: "omitted" });
  });

  it("replaces the other sections with the voice policy and its child model table", () => {
    const entry = {
      providerInstanceId: ProviderInstanceId.make("claude"),
      providerName: "Claude",
      model: "acme-small",
      label: "Acme Small",
      quality: 0.5,
      qualitySource: "coding-agent-index" as const,
      speedRank: 1,
      options: [{ id: "effort", value: "low" }],
    };
    const voice = applyAgentEnhancementsToProviderInput({
      visualizationsEnabled: true,
      agentUiEnabled: true,
      toolReach: "claude-tool-search",
      providerInput: "Fix the login bug.",
      voiceMode: {
        ranking: {
          fetchedAt: null,
          classes: {
            quick: [
              { ...entry, usageLeftPercent: 74 },
              { ...entry, model: "auto", label: "Acme Auto", quality: null, options: [] },
            ],
            standard: [],
            heavy: [],
          },
          unranked: [
            { ...entry, model: "acme-new", label: "Acme New", quality: null, options: [] },
          ],
          providers: [],
        },
      },
    }).providerInput!;
    // Its own block: the wrapper of the other sections calls itself optional.
    expect(voice.startsWith("<t3_voice_mode>")).toBe(true);
    expect(voice).not.toContain("better_t3_agent_enhancements");
    expect(voice).toContain(
      'quick: Acme Small, Claude, 74% usage left target={"providerInstanceId":"claude","model":"acme-small","options":[{"id":"effort","value":"low"}]}',
    );
    expect(voice).toContain(
      'quick: Acme Auto, Claude, no public score target={"providerInstanceId":"claude","model":"auto"}',
    );
    expect(voice).toContain("only when the user names one: claude/acme-new");
    expect(voice).toContain("select:mcp__t3-code__<name>");
    expect(voice).not.toContain("### Diagrams and data visualization");
    expect(voice).not.toContain("### Agent UI");
    expect(voice.endsWith("Fix the login bug.")).toBe(true);

    const bare = applyAgentEnhancementsToProviderInput({
      visualizationsEnabled: false,
      voiceMode: { ranking: null },
    }).providerInput;
    expect(bare).toContain("omit `target`");
    expect(bare).toContain("If this session has none, do the work yourself.");

    expect(markSpokenFollowUp("And push it.").endsWith("</t3_voice_mode>\n\nAnd push it.")).toBe(
      true,
    );
  });

  it("builds the section-entry skill appendix when explicitly enabled", () => {
    const appendix = buildEnabledSkillPromptAppendix(
      {
        phase: "implementation",
        surface: "workflowPhase",
        pageVerticalPadding: { topMm: 12, bottomMm: 12, source: "wizard" },
      },
      { enabledSkillIds: new Set([SECTION_ENTRY_PRINT_LAYOUT_SKILL_ID]) },
    );

    expect(appendix).toContain("### Skill: Section Entry Print Layout");
    expect(appendix).toContain(".section-entries");
    expect(appendix).toContain('"topMm": 12');
    expect(appendix).toContain('"bottomMm": 12');
  });

  it("filters bundled skills by phase and parses customer-form page padding", () => {
    const disabledForChecking = buildEnabledSkillPromptAppendix(
      { phase: "checking", surface: "workflowPhase" },
      { enabledSkillIds: new Set([SECTION_ENTRY_PRINT_LAYOUT_SKILL_ID]) },
    );
    expect(disabledForChecking).toBe("");

    const freeChatAppendix = buildEnabledSkillPromptAppendix(
      {
        surface: "freeChatTools",
        customerFormPromptMarkdown: "- **Page vertical padding:** 7mm",
      },
      { enabledSkillIds: new Set([SECTION_ENTRY_PRINT_LAYOUT_SKILL_ID]) },
    );
    expect(freeChatAppendix).toContain("Configured page vertical padding: 7mm");
    expect(freeChatAppendix).toContain('"topMm": 7');
    expect(freeChatAppendix).toContain('"bottomMm": 7');
  });

  it("injects bundled skills into free-chat system prompts but leaves workflow prompts to callers", () => {
    const out = injectBundledSkillPrompts(
      { system: "base", user: "u" },
      { surface: "freeChatStream" },
      { enabledSkillIds: new Set([SECTION_ENTRY_PRINT_LAYOUT_SKILL_ID]) },
    );
    expect(out.system).toContain("base");
    expect(out.system).toContain("### Skill: Section Entry Print Layout");
    expect(out.user).toBe("u");

    expect(
      injectBundledSkillPrompts(
        { system: "workflow", user: "u" },
        { phase: "implementation", surface: "workflowPhase" },
        { enabledSkillIds: new Set([SECTION_ENTRY_PRINT_LAYOUT_SKILL_ID]) },
      ),
    ).toEqual({ system: "workflow", user: "u" });
  });
});
