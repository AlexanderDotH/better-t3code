import * as Effect from "effect/Effect";
import * as SchemaIssue from "effect/SchemaIssue";
import * as SchemaTransformation from "effect/SchemaTransformation";
import * as Schema from "effect/Schema";
import { TrimmedNonEmptyString, TrimmedString } from "../baseSchemas.ts";
import { CustomModelSetting } from "../model.ts";
import type * as Shared from "../settings.ts";
import { BetterT3ServerSettingsFields, BetterT3ServerSettingsPatchFields } from "./settings.ts";

export interface ProviderSettingsFormSelectOption {
  readonly value: string;
  readonly label: string;
  readonly description?: string | undefined;
}

export type ProviderSettingsFormOptions =
  | readonly ProviderSettingsFormSelectOption[]
  | { readonly source: "models" };

export type ProviderSettingsFormVisibilityCondition =
  | { readonly field: string; readonly equals: string | number | boolean }
  | { readonly field: string; readonly values: ReadonlyArray<string> };

export type BetterT3ProviderSettingsFormControl = "number" | "ordered-string-list";

export interface BetterT3ProviderSettingsFormFields {
  readonly allowCustomValue?: boolean | undefined;
  readonly min?: number | undefined;
  readonly max?: number | undefined;
  readonly step?: number | undefined;
}

const OpenRouterProtocol = Schema.Literals(["chat-completions", "responses"]);
const OpenRouterRoutingMode = Schema.Literals(["openrouter-default", "provider-order", "sort"]);
const OpenRouterRoutingSort = Schema.Literals(["price", "throughput", "latency"]);
const OpenRouterAllowFallbacks = Schema.Literals(["inherit", "enabled", "disabled"]);
const OpenRouterDataCollection = Schema.Literals(["inherit", "allow", "deny"]);
const OpenRouterNonNegativeNumber = Schema.Number.check(
  Schema.isFinite(),
  Schema.isGreaterThanOrEqualTo(0),
);

const optionalOpenRouterNumber = (title: string, description: string) =>
  Schema.optionalKey(OpenRouterNonNegativeNumber).pipe(
    Schema.annotateKey({
      title,
      description,
      providerSettingsForm: { control: "number", min: 0 },
    }),
  );

interface SharedSettings {
  readonly AntigravityAuthMethod: typeof Shared.AntigravityAuthMethod;
  readonly AntigravitySettings: typeof Shared.AntigravitySettings;
  readonly claudeAutoCompactWindowPattern: RegExp;
  readonly ClaudeSettings: typeof Shared.ClaudeSettings;
  readonly CodexSettings: typeof Shared.CodexSettings;
  readonly makeBinaryPathSetting: typeof Shared.makeBinaryPathSetting;
  readonly makeProviderSettingsSchema: typeof Shared.makeProviderSettingsSchema;
}

/** `settings.ts` calls this while it loads, so its own schemas come in as arguments. */
export const betterT3ServerSettings = ({
  AntigravityAuthMethod,
  AntigravitySettings,
  claudeAutoCompactWindowPattern,
  ClaudeSettings,
  CodexSettings,
  makeBinaryPathSetting,
  makeProviderSettingsSchema,
}: SharedSettings) => {
  const ChatGptSettings = makeProviderSettingsSchema(
    {
      enabled: Schema.Boolean.pipe(
        Schema.withDecodingDefault(Effect.succeed(false)),
        Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
      ),
      binaryPath: makeBinaryPathSetting("codex").pipe(
        Schema.annotateKey({
          title: "Auth broker binary path",
          description: "Path to the Codex binary used only for ChatGPT subscription sign-in.",
          providerSettingsForm: { placeholder: "codex", clearWhenEmpty: "omit" },
        }),
      ),
    },
    { order: ["binaryPath"] },
  );

  const OpenRouterSettings = makeProviderSettingsSchema(
    {
      enabled: Schema.Boolean.pipe(
        Schema.withDecodingDefault(Effect.succeed(false)),
        Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
      ),
      protocol: OpenRouterProtocol.pipe(
        Schema.withDecodingDefault(Effect.succeed("chat-completions" as const)),
        Schema.annotateKey({
          title: "Protocol",
          description: "Chat Completions is stable. Open Responses is beta.",
          providerSettingsForm: {
            control: "select",
            options: [
              { value: "chat-completions", label: "Chat Completions" },
              { value: "responses", label: "Open Responses (Beta)" },
            ],
          },
        }),
      ),
      defaultModel: TrimmedString.pipe(
        Schema.withDecodingDefault(Effect.succeed("")),
        Schema.annotateKey({
          title: "Default model",
          description: "Optional. Used when no OpenRouter model is selected.",
          providerSettingsForm: {
            control: "select",
            options: { source: "models" },
            clearWhenEmpty: "persist",
          },
        }),
      ),
      customModels: Schema.Array(TrimmedNonEmptyString).pipe(
        Schema.withDecodingDefault(Effect.succeed([])),
        Schema.annotateKey({
          title: "Custom models and presets",
          description: "Additional model or @preset slugs not returned by the model catalog.",
          providerSettingsForm: {
            control: "ordered-string-list",
            placeholder: "@preset/t3",
          },
        }),
      ),
      contextCompression: Schema.Boolean.pipe(
        Schema.withDecodingDefault(Effect.succeed(false)),
        Schema.annotateKey({
          title: "Context compression",
          description: "Allow OpenRouter to compress messages when the model context is exceeded.",
          providerSettingsForm: { control: "switch" },
        }),
      ),
      routingMode: OpenRouterRoutingMode.pipe(
        Schema.withDecodingDefault(Effect.succeed("openrouter-default" as const)),
        Schema.annotateKey({
          title: "Routing mode",
          description: "Choose OpenRouter routing, an ordered provider list, or metric sorting.",
          providerSettingsForm: {
            control: "select",
            options: [
              { value: "openrouter-default", label: "OpenRouter default" },
              { value: "provider-order", label: "Provider order" },
              { value: "sort", label: "Sort providers" },
            ],
          },
        }),
      ),
      providerOrder: Schema.Array(TrimmedNonEmptyString).pipe(
        Schema.withDecodingDefault(Effect.succeed([])),
        Schema.annotateKey({
          title: "Provider order",
          description: "Try these OpenRouter provider slugs in order.",
          providerSettingsForm: {
            control: "ordered-string-list",
            placeholder: "anthropic",
            visibleWhen: { field: "routingMode", equals: "provider-order" },
          },
        }),
      ),
      routingSort: OpenRouterRoutingSort.pipe(
        Schema.withDecodingDefault(Effect.succeed("price" as const)),
        Schema.annotateKey({
          title: "Provider sort",
          description: "Sort eligible providers by price, throughput, or latency.",
          providerSettingsForm: {
            control: "select",
            options: [
              { value: "price", label: "Price" },
              { value: "throughput", label: "Throughput" },
              { value: "latency", label: "Latency" },
            ],
            visibleWhen: { field: "routingMode", equals: "sort" },
          },
        }),
      ),
      allowFallbacks: OpenRouterAllowFallbacks.pipe(
        Schema.withDecodingDefault(Effect.succeed("inherit" as const)),
        Schema.annotateKey({
          title: "Endpoint fallbacks",
          description: "Inherit the account setting or explicitly enable or disable fallbacks.",
          providerSettingsForm: {
            control: "select",
            options: [
              { value: "inherit", label: "Inherit account setting" },
              { value: "enabled", label: "Enabled" },
              { value: "disabled", label: "Disabled" },
            ],
          },
        }),
      ),
      dataCollection: OpenRouterDataCollection.pipe(
        Schema.withDecodingDefault(Effect.succeed("inherit" as const)),
        Schema.annotateKey({
          title: "Data collection",
          description: "Inherit the account privacy setting or allow or deny data collection.",
          providerSettingsForm: {
            control: "select",
            options: [
              { value: "inherit", label: "Inherit account setting" },
              { value: "allow", label: "Allow" },
              { value: "deny", label: "Deny" },
            ],
          },
        }),
      ),
      requireZdr: Schema.Boolean.pipe(
        Schema.withDecodingDefault(Effect.succeed(false)),
        Schema.annotateKey({
          title: "Require zero data retention",
          description: "Only use endpoints that advertise zero data retention.",
          providerSettingsForm: { control: "switch" },
        }),
      ),
      preferredMinThroughput: optionalOpenRouterNumber(
        "Preferred minimum throughput",
        "Preferred minimum generation throughput in tokens per second.",
      ),
      preferredMaxLatency: optionalOpenRouterNumber(
        "Preferred maximum latency",
        "Preferred maximum generation latency in seconds.",
      ),
      maxPromptPriceUsdPerMillion: optionalOpenRouterNumber(
        "Maximum prompt price",
        "Maximum prompt price in USD per million tokens.",
      ),
      maxCompletionPriceUsdPerMillion: optionalOpenRouterNumber(
        "Maximum completion price",
        "Maximum completion price in USD per million tokens.",
      ),
      maxRequestPriceUsd: optionalOpenRouterNumber(
        "Maximum request price",
        "Maximum price in USD per request.",
      ),
    },
    {
      order: [
        "protocol",
        "defaultModel",
        "customModels",
        "contextCompression",
        "routingMode",
        "providerOrder",
        "routingSort",
        "allowFallbacks",
        "dataCollection",
        "requireZdr",
        "preferredMinThroughput",
        "preferredMaxLatency",
        "maxPromptPriceUsdPerMillion",
        "maxCompletionPriceUsdPerMillion",
        "maxRequestPriceUsd",
      ],
    },
  );

  // Reject unsupported legacy OpenRouter base URLs before constructing a provider instance.
  const OpenRouterDriverSettings = Schema.Unknown.pipe(
    Schema.decodeTo(
      OpenRouterSettings,
      SchemaTransformation.transformEffect({
        decode: (value) => {
          if (
            typeof value === "object" &&
            value !== null &&
            "legacyBaseUrlIncompatible" in value &&
            value.legacyBaseUrlIncompatible === true
          ) {
            return Effect.fail(
              new SchemaIssue.InvalidValue({
                message:
                  "This legacy OpenRouter instance used a non-OpenRouter base URL and cannot be migrated to the native OpenRouter provider.",
              }),
            );
          }
          return Effect.succeed(value as typeof OpenRouterSettings.Encoded);
        },
        encode: (value) => Effect.succeed(value),
      }),
    ),
  );

  const GrokSettings = makeProviderSettingsSchema(
    {
      // Off by default; users opt in from Settings.
      enabled: Schema.Boolean.pipe(
        Schema.withDecodingDefault(Effect.succeed(false)),
        Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
      ),
      binaryPath: makeBinaryPathSetting("grok").pipe(
        Schema.annotateKey({
          title: "Binary path",
          description: "Path to the Grok CLI binary.",
          providerSettingsForm: { placeholder: "grok", clearWhenEmpty: "omit" },
        }),
      ),
      customModels: Schema.Array(CustomModelSetting).pipe(
        Schema.withDecodingDefault(Effect.succeed([])),
        Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
      ),
    },
    {
      order: ["binaryPath"],
    },
  );

  const GeminiSettings = makeProviderSettingsSchema({
    enabled: Schema.Boolean.pipe(
      Schema.withDecodingDefault(Effect.succeed(false)),
      Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
    ),
    customModels: Schema.Array(Schema.String).pipe(
      Schema.withDecodingDefault(Effect.succeed([])),
      Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
    ),
  });

  const OpenAiSettings = makeProviderSettingsSchema({
    enabled: Schema.Boolean.pipe(
      Schema.withDecodingDefault(Effect.succeed(false)),
      Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
    ),
  });

  const OpenCodeSettings = makeProviderSettingsSchema(
    {
      // Off by default; users opt in from Settings.
      enabled: Schema.Boolean.pipe(
        Schema.withDecodingDefault(Effect.succeed(false)),
        Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
      ),
      binaryPath: makeBinaryPathSetting("opencode").pipe(
        Schema.annotateKey({
          title: "Binary path",
          description: "Path to the OpenCode binary.",
          providerSettingsForm: {
            placeholder: "opencode",
            clearWhenEmpty: "omit",
          },
        }),
      ),
      serverUrl: TrimmedString.pipe(
        Schema.withDecodingDefault(Effect.succeed("")),
        Schema.annotateKey({
          title: "Server URL",
          description: "Leave blank to let T3 Code spawn the server when needed.",
          providerSettingsForm: {
            placeholder: "http://127.0.0.1:4096",
            clearWhenEmpty: "omit",
          },
        }),
      ),
      serverPassword: TrimmedString.pipe(
        Schema.withDecodingDefault(Effect.succeed("")),
        Schema.annotateKey({
          title: "Server password",
          description: "Stored in plain text on disk.",
          providerSettingsForm: {
            control: "password",
            placeholder: "Optional",
            clearWhenEmpty: "omit",
          },
        }),
      ),
      customModels: Schema.Array(CustomModelSetting).pipe(
        Schema.withDecodingDefault(Effect.succeed([])),
        Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
      ),
    },
    {
      order: ["binaryPath", "serverUrl", "serverPassword"],
    },
  );

  const CursorSettings = makeProviderSettingsSchema(
    {
      // Off by default like Grok and OpenCode. Users opt in from Settings.
      enabled: Schema.Boolean.pipe(
        Schema.withDecodingDefault(Effect.succeed(false)),
        Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
      ),
      binaryPath: makeBinaryPathSetting("cursor-agent").pipe(
        Schema.annotateKey({
          title: "Binary path",
          description: "Path to the Cursor agent binary.",
          providerSettingsForm: { placeholder: "cursor-agent", clearWhenEmpty: "omit" },
        }),
      ),
      apiEndpoint: TrimmedString.pipe(
        Schema.withDecodingDefault(Effect.succeed("")),
        Schema.annotateKey({
          title: "API endpoint",
          description: "Override the Cursor API endpoint for this instance.",
          providerSettingsForm: {
            placeholder: "https://...",
            clearWhenEmpty: "omit",
          },
        }),
      ),
      customModels: Schema.Array(CustomModelSetting).pipe(
        Schema.withDecodingDefault(Effect.succeed([])),
        Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
      ),
    },
    {
      order: ["binaryPath", "apiEndpoint"],
    },
  );

  const CodexSettingsPatch = Schema.Struct({
    enabled: Schema.optionalKey(Schema.Boolean),
    binaryPath: Schema.optionalKey(TrimmedString),
    homePath: Schema.optionalKey(TrimmedString),
    shadowHomePath: Schema.optionalKey(TrimmedString),
    launchArgs: Schema.optionalKey(TrimmedString),
    customModels: Schema.optionalKey(Schema.Array(CustomModelSetting)),
  });

  const ChatGptSettingsPatch = Schema.Struct({
    enabled: Schema.optionalKey(Schema.Boolean),
    binaryPath: Schema.optionalKey(TrimmedString),
  });

  const OpenRouterSettingsPatch = Schema.Struct({
    enabled: Schema.optionalKey(Schema.Boolean),
    protocol: Schema.optionalKey(OpenRouterProtocol),
    defaultModel: Schema.optionalKey(TrimmedString),
    customModels: Schema.optionalKey(Schema.Array(TrimmedNonEmptyString)),
    contextCompression: Schema.optionalKey(Schema.Boolean),
    routingMode: Schema.optionalKey(OpenRouterRoutingMode),
    providerOrder: Schema.optionalKey(Schema.Array(TrimmedNonEmptyString)),
    routingSort: Schema.optionalKey(OpenRouterRoutingSort),
    allowFallbacks: Schema.optionalKey(OpenRouterAllowFallbacks),
    dataCollection: Schema.optionalKey(OpenRouterDataCollection),
    requireZdr: Schema.optionalKey(Schema.Boolean),
    preferredMinThroughput: Schema.optionalKey(OpenRouterNonNegativeNumber),
    preferredMaxLatency: Schema.optionalKey(OpenRouterNonNegativeNumber),
    maxPromptPriceUsdPerMillion: Schema.optionalKey(OpenRouterNonNegativeNumber),
    maxCompletionPriceUsdPerMillion: Schema.optionalKey(OpenRouterNonNegativeNumber),
    maxRequestPriceUsd: Schema.optionalKey(OpenRouterNonNegativeNumber),
  });

  const ClaudeSettingsPatch = Schema.Struct({
    enabled: Schema.optionalKey(Schema.Boolean),
    binaryPath: Schema.optionalKey(TrimmedString),
    homePath: Schema.optionalKey(TrimmedString),
    customModels: Schema.optionalKey(Schema.Array(CustomModelSetting)),
    launchArgs: Schema.optionalKey(TrimmedString),
    // Validated at the patch boundary so a typo fails the one update with a
    // schema error instead of a generic whole-settings failure.
    autoCompactWindow: Schema.optionalKey(
      TrimmedString.check(Schema.isPattern(claudeAutoCompactWindowPattern)),
    ),
  });

  const CursorSettingsPatch = Schema.Struct({
    enabled: Schema.optionalKey(Schema.Boolean),
    binaryPath: Schema.optionalKey(TrimmedString),
    apiEndpoint: Schema.optionalKey(TrimmedString),
    customModels: Schema.optionalKey(Schema.Array(CustomModelSetting)),
  });

  const GrokSettingsPatch = Schema.Struct({
    enabled: Schema.optionalKey(Schema.Boolean),
    binaryPath: Schema.optionalKey(TrimmedString),
    customModels: Schema.optionalKey(Schema.Array(CustomModelSetting)),
  });

  const AntigravitySettingsPatch = Schema.Struct({
    enabled: Schema.optionalKey(Schema.Boolean),
    authMethod: Schema.optionalKey(AntigravityAuthMethod),
    apiKey: Schema.optionalKey(TrimmedString),
    gcpProject: Schema.optionalKey(TrimmedString),
    gcpLocation: Schema.optionalKey(TrimmedString),
    binaryPath: Schema.optionalKey(TrimmedString),
    customModels: Schema.optionalKey(Schema.Array(CustomModelSetting)),
  });

  const GeminiSettingsPatch = Schema.Struct({
    enabled: Schema.optionalKey(Schema.Boolean),
    customModels: Schema.optionalKey(Schema.Array(Schema.String)),
  });

  const OpenAiSettingsPatch = Schema.Struct({
    enabled: Schema.optionalKey(Schema.Boolean),
  });

  const OpenCodeSettingsPatch = Schema.Struct({
    enabled: Schema.optionalKey(Schema.Boolean),
    binaryPath: Schema.optionalKey(TrimmedString),
    serverUrl: Schema.optionalKey(TrimmedString),
    serverPassword: Schema.optionalKey(TrimmedString),
    customModels: Schema.optionalKey(Schema.Array(CustomModelSetting)),
  });

  return {
    providerSchemas: {
      ChatGptSettings,
      OpenRouterSettings,
      OpenRouterDriverSettings,
      GrokSettings,
      GeminiSettings,
      OpenAiSettings,
      OpenCodeSettings,
      CursorSettings,
    },
    fields: BetterT3ServerSettingsFields,
    // Retained for saved configurations from before provider-instance migration.
    providers: Schema.Struct({
      codex: CodexSettings.pipe(Schema.withDecodingDefault(Effect.succeed({}))),
      claudeAgent: ClaudeSettings.pipe(Schema.withDecodingDefault(Effect.succeed({}))),
      cursor: CursorSettings.pipe(Schema.withDecodingDefault(Effect.succeed({}))),
      grok: GrokSettings.pipe(Schema.withDecodingDefault(Effect.succeed({}))),
      opencode: OpenCodeSettings.pipe(Schema.withDecodingDefault(Effect.succeed({}))),
      antigravity: AntigravitySettings.pipe(Schema.withDecodingDefault(Effect.succeed({}))),
      gemini: GeminiSettings.pipe(Schema.withDecodingDefault(Effect.succeed({}))),
      chatgpt: ChatGptSettings.pipe(Schema.withDecodingDefault(Effect.succeed({}))),
      openrouter: OpenRouterSettings.pipe(Schema.withDecodingDefault(Effect.succeed({}))),
      openai: OpenAiSettings.pipe(Schema.withDecodingDefault(Effect.succeed({}))),
    }).pipe(Schema.withDecodingDefault(Effect.succeed({}))),
    patchFields: {
      ...BetterT3ServerSettingsPatchFields,
      providers: Schema.optionalKey(
        Schema.Struct({
          codex: Schema.optionalKey(CodexSettingsPatch),
          claudeAgent: Schema.optionalKey(ClaudeSettingsPatch),
          cursor: Schema.optionalKey(CursorSettingsPatch),
          grok: Schema.optionalKey(GrokSettingsPatch),
          opencode: Schema.optionalKey(OpenCodeSettingsPatch),
          antigravity: Schema.optionalKey(AntigravitySettingsPatch),
          gemini: Schema.optionalKey(GeminiSettingsPatch),
          chatgpt: Schema.optionalKey(ChatGptSettingsPatch),
          openrouter: Schema.optionalKey(OpenRouterSettingsPatch),
          openai: Schema.optionalKey(OpenAiSettingsPatch),
        }),
      ),
    },
  };
};
