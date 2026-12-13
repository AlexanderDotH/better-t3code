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
import { settingsIndexRowId } from "./components/settings-page-targets";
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

export function buildBetterT3SettingsRows(input: {
  readonly translate: InterfaceTranslator["message"];
  readonly environmentId?: EnvironmentId;
}): Array<ComponentProps<typeof SettingsRow> & SettingsSearchRow> {
  const { translate, environmentId } = input;
  return BETTER_T3_SETTINGS_CATEGORY_IDS.map((category) => {
    const target = "SettingsBetterT3Category";
    const params = { category, ...(environmentId !== undefined ? { environmentId } : {}) };
    return {
      id: settingsIndexRowId({ name: target, params })!,
      target,
      params,
      icon: BETTER_T3_CATEGORY_ICONS[category],
      label: translate(`settings.betterT3.tab.${category}`),
      searchTerms: betterT3CategorySearchTerms(category, translate),
    };
  });
}
