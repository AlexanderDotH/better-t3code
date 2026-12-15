import {
  AntigravitySettings,
  ClaudeSettings,
  CodexSettings,
  DecepticonSettings,
  GeminiSettings,
  OpenAiSettings,
  OpenAiCompatibleSettings,
  LmStudioSettings,
  OpenRouterSettings,
  ChatGptSettings,
  FireworksSettings,
  isProviderDriverKind,
  ProviderDriverKind,
} from "@t3tools/contracts";
import { acpRegistryClient } from "@t3tools/provider-acp-registry/client";
import { makeProviderClientRegistry, type ProviderIcon } from "@t3tools/provider-core/client";
import { modelShortName } from "@t3tools/provider-core/modelShortName";
import { cursorClient } from "@t3tools/provider-cursor/client";
import { fxClient } from "@t3tools/provider-fx/client";
import { kiroClient } from "@t3tools/provider-kiro/client";
import { museClient } from "@t3tools/provider-muse/client";
import { openCodeClient } from "@t3tools/provider-opencode/client";
import { piClient } from "@t3tools/provider-pi/client";

import {
  GEMINI_PROVIDER_ICON,
  OPENAI_PROVIDER_ICON,
  SELF_HOSTED_PROVIDER_ICON,
} from "./providerClientIcons.ts";

// OpenRouter's Ink and Cloud glyphs from https://openrouter.ai/brand.
export const openRouterIcon: ProviderIcon = {
  viewBox: "0 0 1024 730",
  fill: { light: "#03080A", dark: "#FCFCFE" },
  paths: [
    {
      d: "M795.893 0C915.776 0 1012.95 97.9963 1012.95 218.88C1012.95 339.764 915.776 437.76 795.893 437.76L1011.2 654.869C1038.55 682.447 1019.18 729.6 980.504 729.6H361.77C161.97 729.6 0 566.273 0 364.8C0 163.327 161.97 0 361.77 0L795.893 0ZM361.77 145.92C241.89 145.92 144.708 243.916 144.708 364.8C144.708 485.684 241.89 583.68 361.77 583.68C481.649 583.68 578.831 485.684 578.831 364.8C578.831 243.916 481.649 145.92 361.77 145.92Z",
    },
  ],
};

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

// ElevenLabs' two-bar mark from https://elevenlabs.io/brand.
export const elevenLabsIcon: ProviderIcon = {
  viewBox: "0 0 24 24",
  fill: { light: "#000000", dark: "#FFFFFF" },
  paths: [{ d: "M7 3h3.5v18H7zM13.5 3H17v18h-3.5z" }],
};

// xAI's mark, used by its speech APIs.
export const xaiIcon: ProviderIcon = {
  viewBox: "0 0 24 24",
  fill: { light: "#0F0F0F", dark: "#F5F5F5" },
  paths: [
    {
      d: "M9.26905 15.284L17.2479 9.36086C17.6391 9.07047 18.1981 9.18374 18.3845 9.63478C19.3655 12.0135 18.9272 14.8721 16.9755 16.8349C15.0238 18.7976 12.3082 19.228 9.8261 18.2477L7.1146 19.5102C11.0037 22.1834 15.7263 21.5223 18.6774 18.5525C21.0182 16.1985 21.7432 12.9897 21.0653 10.0961L21.0714 10.1023C20.0884 5.85143 21.3131 4.15233 23.8218 0.677913C23.8812 0.595532 23.9406 0.513151 24 0.428711L20.6987 3.74866V3.73836L9.267 15.2861",
    },
    {
      d: "M7.62249 16.7237C4.83113 14.0422 5.3124 9.89222 7.69417 7.49905C9.45541 5.72786 12.341 5.00497 14.86 6.06768L17.5653 4.81138C17.0779 4.45714 16.4533 4.07613 15.7365 3.80839C12.4966 2.46764 8.6178 3.13492 5.98413 5.78141C3.45081 8.32904 2.65415 12.2463 4.02219 15.5889C5.04412 18.0871 3.36889 19.8541 1.68137 21.6377C1.08337 22.2699 0.483318 22.9022 0 23.5716L7.62045 16.7257",
    },
  ],
};

export const providerClients = makeProviderClientRegistry([
  {
    driverKind: ProviderDriverKind.make("codex"),
    label: "Codex",
    modelFamilies: ["GPT-", "GPT "],
    acpRegistryAgentIds: ["codex-acp"],
    settingsSchema: CodexSettings,
  },
  {
    driverKind: ProviderDriverKind.make("claudeAgent"),
    label: "Claude",
    modelFamilies: ["Claude "],
    acpRegistryAgentIds: ["claude-acp"],
    settingsSchema: ClaudeSettings,
  },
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
  cursorClient,
  fxClient,
  openCodeClient,
  {
    driverKind: ProviderDriverKind.make("antigravity"),
    label: "Antigravity",
    modelFamilies: ["Gemini "],
    acpRegistryAgentIds: ["antigravity-acp"],
    settingsSchema: AntigravitySettings,
  },
  {
    driverKind: ProviderDriverKind.make("decepticon"),
    // oxlint-disable-next-line t3code/no-untranslated-copy -- provider product name
    label: "Decepticon",
    modelFamilies: [],
    settingsSchema: DecepticonSettings,
  },
  kiroClient,
  museClient,
  piClient,
  acpRegistryClient,
]);

export function getProviderClient(driver: string | null | undefined) {
  return isProviderDriverKind(driver) ? providerClients.get(driver) : undefined;
}

export function resolveModelShortName(
  model: { readonly name: string; readonly shortName?: string | undefined },
  driverKind: ProviderDriverKind | null | undefined,
): string | undefined {
  if (model.shortName) return model.shortName;
  const families = driverKind ? providerClients.get(driverKind)?.modelFamilies : undefined;
  return modelShortName(model.name, families ?? []);
}
