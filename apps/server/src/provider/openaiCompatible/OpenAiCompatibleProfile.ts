export type OpenAiCompatibleDriverKind = "openaiCompatible" | "lmstudio" | "fireworks";

export interface OpenAiCompatiblePinnedModel {
  readonly id: string;
  readonly name: string;
  readonly shortName?: string;
  readonly description?: string;
  readonly contextWindowTokens?: number;
  /** A router answers with another model; that model is reported on the turn. */
  readonly router?: boolean;
}

export interface OpenAiCompatibleProfile {
  readonly driverKind: OpenAiCompatibleDriverKind;
  readonly displayName: string;
  /** Hosted services pin their API base URL and speak Chat Completions only. */
  readonly fixedBaseUrl?: string;
  /** Sensitive instance environment variable used when no key is stored. */
  readonly apiKeyEnvironmentVariable?: string;
  readonly apiKeyPlaceholder?: string;
  readonly requiresApiKey: boolean;
  readonly catalog: "models" | "fireworks-serverless";
  /** Listed first and kept selectable even when the catalog cannot be read. */
  readonly pinnedModels: ReadonlyArray<OpenAiCompatiblePinnedModel>;
  /** Empty means no selector and `reasoning_effort` is never sent. */
  readonly reasoningEfforts: ReadonlyArray<{ readonly id: string; readonly label: string }>;
  readonly chatCompletions: {
    readonly replayReasoning: boolean;
    readonly streamUsage: boolean;
    readonly promptCacheKey: boolean;
  };
  /** Maps plan and billing statuses (402, 403, 412) to their own errors instead of auth failures. */
  readonly planErrors: boolean;
  /** The service meters a plan whose usage the API key can read. */
  readonly planUsage?: "fireworks-nexus";
}

export const FIREWORKS_BASE_URL = "https://api.fireworks.ai/inference/v1";
// Plan-aware: Nexus Pro and Team keys only see the router here, while /models lists everything.
export const FIREWORKS_SERVERLESS_MODELS_URL =
  "https://api.fireworks.ai/v1/serverless/models?use_cases=coding";

const GENERIC_ENDPOINT = {
  requiresApiKey: false,
  catalog: "models",
  pinnedModels: [],
  reasoningEfforts: [],
  chatCompletions: { replayReasoning: false, streamUsage: false, promptCacheKey: false },
  planErrors: false,
} as const;

export const OPENAI_COMPATIBLE_PROFILES: Readonly<
  Record<OpenAiCompatibleDriverKind, OpenAiCompatibleProfile>
> = {
  openaiCompatible: {
    ...GENERIC_ENDPOINT,
    driverKind: "openaiCompatible",
    displayName: "OpenAI Compatible",
  },
  lmstudio: { ...GENERIC_ENDPOINT, driverKind: "lmstudio", displayName: "LM Studio" },
  fireworks: {
    driverKind: "fireworks",
    displayName: "Fireworks",
    fixedBaseUrl: FIREWORKS_BASE_URL,
    apiKeyEnvironmentVariable: "FIREWORKS_API_KEY",
    apiKeyPlaceholder: "fw_…",
    requiresApiKey: true,
    catalog: "fireworks-serverless",
    pinnedModels: [
      {
        id: "auto",
        name: "Nexus Auto",
        shortName: "Auto",
        router: true,
        description: "Fireworks picks a model for each request.",
        contextWindowTokens: 1_048_575,
      },
    ],
    reasoningEfforts: [
      { id: "low", label: "Low" },
      { id: "medium", label: "Medium" },
      { id: "high", label: "High" },
      { id: "max", label: "Max" },
    ],
    chatCompletions: { replayReasoning: true, streamUsage: true, promptCacheKey: true },
    planErrors: true,
    planUsage: "fireworks-nexus",
  },
};
