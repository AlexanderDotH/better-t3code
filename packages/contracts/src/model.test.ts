import { describe, expect, it } from "vite-plus/test";
import * as Schema from "effect/Schema";

import {
  CLAUDE_DRIVER_KIND,
  CODEX_DRIVER_KIND,
  CURSOR_DRIVER_KIND,
  DEFAULT_MODEL_BY_PROVIDER,
  GEMINI_DRIVER_KIND,
  GROK_DRIVER_KIND,
  ModelCapabilities,
  OPENCODE_DRIVER_KIND,
  PROVIDER_DISPLAY_NAMES,
} from "./model.ts";
import {
  AgentReasoningEffort,
  DEFAULT_AGENT_REASONING_EFFORT,
  LEGACY_MODEL_SELECTION_SUPPORT,
  ModelSelectionPurpose,
} from "./betterT3/modelSupport.ts";

const decodeAgentReasoningEffort = Schema.decodeUnknownSync(AgentReasoningEffort);
const decodeModelCapabilities = Schema.decodeUnknownSync(ModelCapabilities);
const decodeModelSelectionPurpose = Schema.decodeUnknownSync(ModelSelectionPurpose);

describe("multi-provider model contracts", () => {
  it("defines defaults for exactly the native provider drivers", () => {
    expect(DEFAULT_MODEL_BY_PROVIDER).toEqual({
      antigravity: "antigravity-default",
      fx: "default",
      muse: "default",
      pi: "default",
      acpRegistry: "default",
      [CODEX_DRIVER_KIND]: "gpt-6-astra",
      [CLAUDE_DRIVER_KIND]: "claude-opus-5-5",
      [CURSOR_DRIVER_KIND]: "auto",
      kiro: "default",
      [OPENCODE_DRIVER_KIND]: "opencode/big-pickle",
      [GEMINI_DRIVER_KIND]: "gemini-3.6-flash",
    });
  });

  it("keeps the retired Grok driver readable without confusing it with the active SDK", () => {
    expect(PROVIDER_DISPLAY_NAMES).toEqual({
      antigravity: "Antigravity",
      fx: "fx",
      muse: "Muse Code",
      pi: "Pi",
      acpRegistry: "ACP Registry",
      lmstudio: "LM Studio",
      fireworks: "Fireworks",
      openaiCompatible: "OpenAI Compatible",
      [CODEX_DRIVER_KIND]: "Codex",
      [CLAUDE_DRIVER_KIND]: "Claude",
      [CURSOR_DRIVER_KIND]: "Grok Build",
      [GROK_DRIVER_KIND]: "Grok Build (legacy ACP)",
      kiro: "Kiro",
      [OPENCODE_DRIVER_KIND]: "OpenCode",
      [GEMINI_DRIVER_KIND]: "Gemini",
    });
  });

  it("retains provider-independent reasoning effort contracts", () => {
    expect(DEFAULT_AGENT_REASONING_EFFORT).toBe("medium");
    expect(decodeAgentReasoningEffort("minimal")).toBe("minimal");
  });

  it("keeps provider options on the existing select and boolean descriptor surface", () => {
    const capabilities = decodeModelCapabilities({
      optionDescriptors: [
        {
          id: "reasoningEffort",
          label: "Reasoning",
          type: "select",
          options: [
            { id: "medium", label: "Medium", isDefault: true },
            { id: "xhigh", label: "Very high" },
          ],
          currentValue: "medium",
        },
        {
          id: "fastMode",
          label: "Fast mode",
          type: "boolean",
          currentValue: false,
        },
      ],
    });

    expect(capabilities.optionDescriptors?.map((descriptor) => descriptor.type)).toEqual([
      "select",
      "boolean",
    ]);
  });

  it("decodes optional model context-window metadata without changing older capabilities", () => {
    expect(
      decodeModelCapabilities({
        contextWindow: {
          defaultTokens: 272_000,
          maxTokens: 872_000,
          effectivePercent: 95,
        },
      }),
    ).toEqual({
      contextWindow: {
        defaultTokens: 272_000,
        maxTokens: 872_000,
        effectivePercent: 95,
      },
    });
    expect(decodeModelCapabilities({})).toEqual({});
  });

  it("decodes optional model modality, pricing, and tool-support metadata", () => {
    expect(
      decodeModelCapabilities({
        inputModalities: ["text", "image"],
        outputModalities: ["text"],
        pricing: { promptUsdPerMillion: 2, completionUsdPerMillion: 10 },
        toolSupport: { tools: true, parallelToolCalls: true, toolChoice: true },
      }),
    ).toEqual({
      inputModalities: ["text", "image"],
      outputModalities: ["text"],
      pricing: { promptUsdPerMillion: 2, completionUsdPerMillion: 10 },
      toolSupport: { tools: true, parallelToolCalls: true, toolChoice: true },
    });
  });

  it("decodes explicit selection roles while leaving legacy capabilities unmodified", () => {
    expect(
      decodeModelCapabilities({
        selectionSupport: {
          agent: false,
          textGeneration: false,
          decision: "native",
        },
      }),
    ).toEqual({
      selectionSupport: {
        agent: false,
        textGeneration: false,
        decision: "native",
      },
    });
    expect(decodeModelCapabilities({})).toEqual({});
    expect(LEGACY_MODEL_SELECTION_SUPPORT).toEqual({
      agent: true,
      textGeneration: true,
      decision: "prompted",
    });
    expect(decodeModelSelectionPurpose("text-generation")).toBe("text-generation");
    expect(() => decodeModelSelectionPurpose("review")).toThrow();
    expect(() =>
      decodeModelCapabilities({
        selectionSupport: {
          agent: false,
          textGeneration: false,
          decision: "system-one",
        },
      }),
    ).toThrow();
  });
});
