import {
  BETTER_T3_SETTINGS_CATEGORY_IDS,
  getBetterT3SettingsSubgroups,
  type BetterT3SettingsCategoryId,
  type BetterT3SettingsSubgroupId,
} from "@t3tools/client-runtime/better-t3-settings-layout";
import { BETTER_T3_FEATURE_REGISTRY, type EnvironmentId } from "@t3tools/contracts";
import {
  isInterfaceMessageKey,
  type InterfaceMessageKey,
  type InterfaceTranslator,
} from "@t3tools/shared/interfaceLanguage";
import type { ComponentProps } from "react";
import { BETTER_T3_CATEGORY_ICONS } from "./better-t3-category-icons";
import type { SettingsRow } from "./components/SettingsRow";
import { mergedSettingsPage } from "./components/settings-page-targets";
import type { SettingsSearchRow } from "./settings-search";
import { msg } from "gt-react-native";

import { m, type MessageResolver } from "../../i18n/messages";

export function resolveAgentAwarenessPlatformPresentation(
  platform: string,
  resolve: MessageResolver = m,
): {
  readonly supported: boolean;
  readonly subtitle: string | undefined;
} {
  return platform === "ios" || platform === "android"
    ? { supported: true, subtitle: undefined }
    : { supported: false, subtitle: resolve(msg("Unavailable on this platform")) };
}

const SUPPLEMENTAL_BETTER_T3_SEARCH_MESSAGES: Partial<
  Record<BetterT3SettingsSubgroupId, readonly InterfaceMessageKey[]>
> = {
  "composer-input": ["mobile.settings.agents.improvePrompts"],
  "plan-mode": ["mobile.settings.agents.parallelImplementation"],
  fetch: ["mobile.settings.agents.fetchMode"],
  "context-display": ["settings.contextMeter.label", "settings.contextMeter.description"],
  "response-metrics": ["settings.responseMetrics.label", "settings.responseMetrics.description"],
  "sidebar-hidden": ["sidebar.project.hiddenList"],
  "usage-accounts": ["mobile.agents.cursorKeychain"],
  "one-password": [
    "onePasswordVault.enable.label",
    "onePasswordVault.agentAccess.label",
    "onePasswordVault.browse",
  ],
};

function betterT3CategorySearchTerms(
  category: BetterT3SettingsCategoryId,
  translate: InterfaceTranslator["message"],
): string[] {
  return getBetterT3SettingsSubgroups(category).flatMap((group) => [
    translate(group.titleMessageId),
    ...(SUPPLEMENTAL_BETTER_T3_SEARCH_MESSAGES[group.id] ?? []).map((key) => translate(key)),
    ...group.targetIds.map((target) => target.replaceAll(/[.-]/g, " ")),
    ...BETTER_T3_FEATURE_REGISTRY.filter(
      (feature) =>
        group.featureIds.includes(feature.id) &&
        feature.availability.surfaces.some(
          (surface) => surface === "phone" || surface === "tablet",
        ),
    ).flatMap((feature) =>
      [feature.labelMessageId, feature.descriptionMessageId].flatMap((key) =>
        isInterfaceMessageKey(key) ? [translate(key)] : [],
      ),
    ),
  ]);
}

const categoryLabels: Partial<Record<BetterT3SettingsCategoryId, string>> = {
  general: msg("Language & behavior"),
  appearance: msg("Theme & text"),
  chat: msg("Messages & feedback"),
  agents: msg("Planning & models"),
  usage: msg("Limits & budgets"),
  system: msg("Resources"),
};

export function mobileCategoryLabel(
  category: BetterT3SettingsCategoryId,
  translate: InterfaceTranslator["message"],
  resolve: MessageResolver,
) {
  const label = categoryLabels[category];
  return label === undefined ? translate(`settings.betterT3.tab.${category}`) : resolve(label);
}

type SettingsListRow = ComponentProps<typeof SettingsRow> & SettingsSearchRow;

export function buildBetterT3SettingsRows(input: {
  readonly translate: InterfaceTranslator["message"];
  readonly resolve?: MessageResolver;
  readonly environmentId?: EnvironmentId;
}) {
  const { translate, environmentId, resolve = m } = input;
  const rows: Partial<Record<BetterT3SettingsCategoryId, SettingsListRow>> = {};
  for (const category of BETTER_T3_SETTINGS_CATEGORY_IDS) {
    const target = mergedSettingsPage(category);
    const previousLabel = translate(`settings.betterT3.tab.${category}`);
    rows[category] = {
      id: target ?? `SettingsBetterT3Category:${category}`,
      ...(target
        ? { target }
        : {
            target: "SettingsBetterT3Category",
            params: { category, ...(environmentId !== undefined ? { environmentId } : {}) },
          }),
      icon: BETTER_T3_CATEGORY_ICONS[category],
      label: mobileCategoryLabel(category, translate, resolve),
      searchTerms: [
        resolve(msg("Better T3")),
        previousLabel,
        ...betterT3CategorySearchTerms(category, translate),
      ],
    };
  }
  return rows;
}
