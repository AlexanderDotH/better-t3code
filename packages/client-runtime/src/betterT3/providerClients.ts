import {
  ChatGptSettings,
  FireworksSettings,
  GeminiSettings,
  LmStudioSettings,
  OpenAiCompatibleSettings,
  OpenAiSettings,
  OpenRouterSettings,
  ProviderDriverKind,
} from "@t3tools/contracts";
import type { ProviderClientDefinition, ProviderIcon } from "@t3tools/provider-core/client";
import {
  GEMINI_PROVIDER_ICON,
  OPENAI_PROVIDER_ICON,
  SELF_HOSTED_PROVIDER_ICON,
} from "../providerClientIcons.ts";

// Fireworks' mark from https://lobehub.com/icons/fireworks.
const fireworksIcon: ProviderIcon = {
  viewBox: "0 0 24 24",
  fill: { light: "#5019C5", dark: "#A78BFA" },
  paths: [
    {
      d: "M14.8 5l-2.801 6.795L9.195 5H7.397l3.072 7.428a1.64 1.64 0 003.038.002L16.598 5H14.8zm1.196 10.352l5.124-5.244-.699-1.669-5.596 5.739a1.664 1.664 0 00-.343 1.807 1.642 1.642 0 001.516 1.012L16 17l8-.02-.699-1.669-7.303.041h-.002zM2.88 10.104l.699-1.669 5.596 5.739c.468.479.603 1.189.343 1.807a1.643 1.643 0 01-1.516 1.012l-8-.018-.002.002.699-1.669 7.303.042-5.122-5.246z",
      fillRule: "evenodd",
    },
  ],
};

export const betterT3ProviderClients = (
  openRouterIcon: ProviderIcon,
): ReadonlyArray<ProviderClientDefinition> => [
  {
    driverKind: ProviderDriverKind.make("chatgpt"),
    icon: OPENAI_PROVIDER_ICON,
    // oxlint-disable-next-line t3code/no-untranslated-copy -- provider product name
    label: "ChatGPT Subscription",
    modelFamilies: ["GPT-", "GPT "],
    settingsSchema: ChatGptSettings,
  },
  {
    driverKind: ProviderDriverKind.make("openai"),
    icon: OPENAI_PROVIDER_ICON,
    // oxlint-disable-next-line t3code/no-untranslated-copy -- provider product name
    label: "OpenAI Responses",
    modelFamilies: ["GPT-", "GPT "],
    settingsSchema: OpenAiSettings,
    // oxlint-disable-next-line t3code/no-untranslated-copy -- provider registry metadata stays English, like the provider packages' environmentFields
    environmentFields: [{ name: "OPENAI_API_KEY", label: "API key", sensitive: true }],
  },
  {
    driverKind: ProviderDriverKind.make("openrouter"),
    icon: openRouterIcon,
    label: "OpenRouter",
    modelFamilies: [],
    settingsSchema: OpenRouterSettings,
    // oxlint-disable-next-line t3code/no-untranslated-copy -- provider registry metadata stays English, like the provider packages' environmentFields
    environmentFields: [{ name: "OPENROUTER_API_KEY", label: "API key", sensitive: true }],
  },
  {
    driverKind: ProviderDriverKind.make("openaiCompatible"),
    icon: SELF_HOSTED_PROVIDER_ICON,
    // oxlint-disable-next-line t3code/no-untranslated-copy -- provider product name
    label: "OpenAI Compatible",
    modelFamilies: [],
    settingsSchema: OpenAiCompatibleSettings,
  },
  {
    driverKind: ProviderDriverKind.make("lmstudio"),
    icon: SELF_HOSTED_PROVIDER_ICON,
    // oxlint-disable-next-line t3code/no-untranslated-copy -- provider product name
    label: "LM Studio",
    modelFamilies: [],
    settingsSchema: LmStudioSettings,
  },
  {
    driverKind: ProviderDriverKind.make("fireworks"),
    icon: fireworksIcon,
    // oxlint-disable-next-line t3code/no-untranslated-copy -- provider product name
    label: "Fireworks",
    modelFamilies: [],
    routerModels: ["auto"],
    settingsSchema: FireworksSettings,
    // oxlint-disable-next-line t3code/no-untranslated-copy -- provider registry metadata stays English, like the provider packages' environmentFields
    environmentFields: [{ name: "FIREWORKS_API_KEY", label: "API key", sensitive: true }],
  },
  {
    driverKind: ProviderDriverKind.make("gemini"),
    icon: GEMINI_PROVIDER_ICON,
    // oxlint-disable-next-line t3code/no-untranslated-copy -- provider product name
    label: "Gemini",
    modelFamilies: ["Gemini "],
    settingsSchema: GeminiSettings,
    // oxlint-disable-next-line t3code/no-untranslated-copy -- provider registry metadata stays English, like the provider packages' environmentFields
    environmentFields: [{ name: "GEMINI_API_KEY", label: "API key", sensitive: true }],
  },
];
