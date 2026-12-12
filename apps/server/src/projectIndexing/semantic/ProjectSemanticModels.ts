import {
  isManagedDriverAllowed,
  LM_STUDIO_BASE_URL,
  normalizeAiEndpointBaseUrl,
  resolveProjectProviderInstanceEnabled,
  type ManagedPolicySummary,
  type ModelSelection,
  type ProjectId,
  type ProjectIndexSettings,
  type ServerProvider,
  type ServerSettings,
} from "@t3tools/contracts";
import { isFetchCapableProvider } from "@t3tools/shared/fetchMode";
import { exhaustedUsageWindow } from "@t3tools/shared/usageLimits";
import * as ByteSize from "effect/ByteSize";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import {
  FetchHttpClient,
  HttpClient,
  HttpClientRequest,
  HttpClientResponse,
  HttpIncomingMessage,
} from "effect/http";
import { makeOpenAiCompatibleCredentialStore } from "../../provider/openaiCompatible/OpenAiCompatibleCredentialStore.ts";
import { usageHardBudgetBlockReason } from "../../provider/usageHardBudget.ts";
import { modelSupportsSelectionPurpose } from "../../provider/ModelSelectionPurposePolicy.ts";
import type { SemanticRate } from "./ProjectSemanticStore.ts";

export class SemanticUnavailable extends Schema.TaggedError<SemanticUnavailable>()(
  "SemanticUnavailable",
  { message: Schema.String },
) {}

export function semanticModelSelection(
  preferences: ProjectIndexSettings,
  settings: ServerSettings,
  providers: readonly ServerProvider[],
  project: ProjectId,
  policy: ManagedPolicySummary | undefined,
): ModelSelection {
  if (preferences.summaryModel) return preferences.summaryModel;
  for (const provider of providers) {
    if (
      !isFetchCapableProvider(provider) ||
      provider.status !== "ready" ||
      !resolveProjectProviderInstanceEnabled(settings, project, provider.instanceId) ||
      !isManagedDriverAllowed(policy, provider.driver)
    )
      continue;
    const model = provider.models.find(
      (m) =>
        /luna/i.test(m.slug) &&
        m.supportsTextGeneration !== false &&
        modelSupportsSelectionPurpose(m, "text-generation") &&
        !!m.capabilities?.contextWindow,
    );
    if (model) return { instanceId: provider.instanceId, model: model.slug };
  }
  return settings.textGenerationModelSelection;
}

export function semanticDispatchTarget(
  selection: ModelSelection,
  embedding: boolean,
  settings: ServerSettings,
  providers: readonly ServerProvider[],
  project: ProjectId,
  policy: ManagedPolicySummary | undefined,
  now: number,
) {
  const instance = selection.instanceId;
  const provider = providers.find((p) => p.instanceId === instance);
  const model = provider?.models.find((m) => m.slug === selection.model);
  if (
    !provider?.enabled ||
    !model ||
    !provider.installed ||
    provider.availability === "unavailable" ||
    !isManagedDriverAllowed(policy, provider.driver) ||
    !resolveProjectProviderInstanceEnabled(settings, project, instance) ||
    (!embedding &&
      (provider.status !== "ready" ||
        model.supportsTextGeneration === false ||
        !isFetchCapableProvider(provider) ||
        !modelSupportsSelectionPurpose(model, "text-generation")))
  ) {
    throw new SemanticUnavailable({
      message: "The selected analysis model is unavailable for this project.",
    });
  }
  if (
    (settings.usageHardBudgetEnabled && usageHardBudgetBlockReason(provider.usageLimits, now)) ||
    exhaustedUsageWindow(provider, now, model.slug)
  )
    throw new SemanticUnavailable({
      message: "The provider usage allowance is exhausted or unavailable.",
    });
  let endpoint: string | undefined;
  if (embedding) {
    const config = settings.providerInstances[instance];
    if (
      !config ||
      config.driver !== provider.driver ||
      (config.driver !== "lmstudio" && config.driver !== "openaiCompatible") ||
      model.isVerified === false ||
      !/embed|bge-|e5-|nomic-embed/i.test(model.slug)
    )
      throw new SemanticUnavailable({
        message:
          "Choose a discovered embedding model from LM Studio or an OpenAI-compatible provider.",
      });
    const raw = config.config;
    const url =
      raw && typeof raw === "object" && "baseUrl" in raw && typeof raw.baseUrl === "string"
        ? raw.baseUrl
        : config.driver === "lmstudio"
          ? LM_STUDIO_BASE_URL
          : "";
    endpoint = normalizeAiEndpointBaseUrl(url);
    const parsed = new URL(endpoint);
    if (
      parsed.protocol !== "https:" &&
      !["127.0.0.1", "[::1]", "localhost"].includes(parsed.hostname)
    )
      throw new SemanticUnavailable({ message: "Use HTTPS for remote embedding endpoints." });
  }
  const subscription =
    !provider.auth.endpoint &&
    !/usage_based/i.test(provider.auth.plan?.id ?? "") &&
    ((provider.driver === "codex" && provider.auth.type === "chatgpt") ||
      (provider.driver === "claudeAgent" &&
        provider.auth.type !== "apiKey" &&
        /subscription/i.test(provider.auth.label ?? "")));
  const free =
    subscription ||
    (provider.driver === "lmstudio" &&
      !!endpoint &&
      ["127.0.0.1", "[::1]", "localhost"].includes(new URL(endpoint).hostname));
  const price = Object.hasOwn(settings.usagePriceOverrides, model.slug)
    ? settings.usagePriceOverrides[model.slug]
    : undefined;
  const input =
    price?.inputCostPerMillionTokens ?? model.capabilities?.pricing?.promptUsdPerMillion;
  const output = embedding
    ? 0
    : (price?.outputCostPerMillionTokens ?? model.capabilities?.pricing?.completionUsdPerMillion);
  const rate: SemanticRate = {
    metered: !free,
    input: free ? 0 : (input ?? NaN),
    output: free ? 0 : (output ?? NaN),
  };
  if (!Number.isFinite(rate.input) || !Number.isFinite(rate.output))
    throw new SemanticUnavailable({
      message: "Metered analysis is paused until this model has input and output prices.",
    });
  return { rate, endpoint };
}

const decodeEmbedding = HttpClientResponse.schemaBodyJson(
  Schema.Struct({
    data: Schema.Array(
      Schema.Struct({
        embedding: Schema.Array(Schema.Number.check(Schema.isFinite())).check(
          Schema.isMinLength(1),
          Schema.isMaxLength(8192),
        ),
      }),
    ).check(Schema.isMinLength(1), Schema.isMaxLength(1)),
    usage: Schema.optionalKey(
      Schema.Struct({ prompt_tokens: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)) }),
    ),
  }),
);

export const requestEmbedding = Effect.fn("ProjectIntelligenceSemantic.requestEmbedding")(
  function* (selection: ModelSelection, baseUrl: string, input: string) {
    const credentials = yield* makeOpenAiCompatibleCredentialStore({
      instanceId: selection.instanceId,
      baseUrl,
    });
    const key = yield* credentials.readStored;
    const client = yield* HttpClient.HttpClient;
    let request = HttpClientRequest.post(baseUrl + "/embeddings");
    if (Option.isSome(key))
      request = request.pipe(HttpClientRequest.bearerToken(Redacted.value(key.value)));
    request = yield* HttpClientRequest.bodyJson(request, {
      input,
      model: selection.model,
      encoding_format: "float",
    });
    const response = yield* client.execute(request).pipe(
      Effect.provideService(FetchHttpClient.RequestInit, {
        redirect: "manual",
        credentials: "omit",
      }),
    );
    if (response.status < 200 || response.status >= 300)
      return yield* new SemanticUnavailable({
        message: "The embedding endpoint rejected the request.",
      });
    const decoded = yield* decodeEmbedding(response).pipe(
      Effect.provideService(HttpIncomingMessage.MaxBodySize, ByteSize.kibibytes(512)),
    );
    return {
      vector: decoded.data[0]!.embedding,
      inputTokens: decoded.usage?.prompt_tokens,
      outputTokens: 0,
    };
  },
  Effect.timeout("30 seconds"),
  Effect.provide(FetchHttpClient.layer),
);

/** Deterministic subword vectors for local retrieval, including code identifiers. */
export function localVector(text: string) {
  const vector = Array<number>(256).fill(0);
  const terms =
    text
      .slice(0, 8000)
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu) ?? [];
  const add = (value: string, weight: number) => {
    let hash = 2166136261;
    for (let i = 0; i < value.length; i++) hash = Math.imul(hash ^ value.charCodeAt(i), 16777619);
    const index = hash & 255;
    vector[index] = vector[index]! + (hash < 0 ? -weight : weight);
  };
  for (const term of new Set(terms)) {
    add(term, 1);
    for (let i = 0; i < term.length - 2; i++) add(term.slice(i, i + 3), 0.25);
  }
  return vector;
}

export function similarity(a: readonly number[], b: readonly number[]) {
  if (a.length !== b.length) return 0;
  let dot = 0,
    left = 0,
    right = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i]!,
      y = b[i]!;
    dot += x * y;
    left += x * x;
    right += y * y;
  }
  const cosine = dot / Math.sqrt(left * right);
  return Number.isFinite(cosine) ? Math.min(1, Math.max(0, cosine)) : 0;
}
