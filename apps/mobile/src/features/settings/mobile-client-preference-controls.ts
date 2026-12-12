import type { DiffColorScheme, EffortDisplay, TimestampFormat } from "@t3tools/contracts";
import type { InterfaceMessageKey } from "@t3tools/shared/interfaceLanguage";
import { MOBILE_CLIENT_PREFERENCE_DEFAULTS } from "../../persistence/mobile-preferences";

export const MOBILE_CLIENT_PREFERENCE_GROUPS = {
  general: [
    "confirmThreadUnpin",
    "confirmThreadArchive",
    "confirmThreadDelete",
    "timestampFormat",
    "inAppNotificationsEnabled",
  ],
  appearance: ["effortDisplay"],
  chat: ["composerRichTextEnabled", "showSkillsInSlashMenu"],
  diffs: [
    "pullRequestLinksOpenInApp",
    "diffIgnoreWhitespace",
    "diffFilesCollapsed",
    "diffColorScheme",
  ],
} as const;

export type MobileClientPreferenceGroup = keyof typeof MOBILE_CLIENT_PREFERENCE_GROUPS;
type MobileClientControlKey =
  (typeof MOBILE_CLIENT_PREFERENCE_GROUPS)[MobileClientPreferenceGroup][number];

export const MOBILE_CLIENT_CONTROL_LABELS = {
  confirmThreadUnpin: "mobile.prefs.confirmThreadUnpin",
  confirmThreadArchive: "mobile.prefs.confirmThreadArchive",
  confirmThreadDelete: "mobile.prefs.confirmThreadDelete",
  timestampFormat: "mobile.prefs.timestampFormat",
  inAppNotificationsEnabled: "mobile.prefs.inAppNotificationsEnabled",
  effortDisplay: "mobile.prefs.effortDisplay",
  composerRichTextEnabled: "mobile.prefs.composerRichTextEnabled",
  showSkillsInSlashMenu: "mobile.prefs.showSkillsInSlashMenu",
  pullRequestLinksOpenInApp: "mobile.prefs.pullRequestLinksOpenInApp",
  diffIgnoreWhitespace: "mobile.prefs.diffIgnoreWhitespace",
  diffFilesCollapsed: "mobile.prefs.diffFilesCollapsed",
  diffColorScheme: "mobile.prefs.diffColorScheme",
} as const satisfies Record<MobileClientControlKey, InterfaceMessageKey>;

export const MOBILE_CLIENT_CONTROL_OPTIONS = {
  timestampFormat: ["locale", "12-hour", "24-hour"],
  effortDisplay: ["label", "bars"],
  diffColorScheme: ["red-green", "blue-orange"],
} as const satisfies {
  readonly timestampFormat: ReadonlyArray<TimestampFormat>;
  readonly effortDisplay: ReadonlyArray<EffortDisplay>;
  readonly diffColorScheme: ReadonlyArray<typeof DiffColorScheme.Type>;
};

type MobileClientControlOption =
  (typeof MOBILE_CLIENT_CONTROL_OPTIONS)[keyof typeof MOBILE_CLIENT_CONTROL_OPTIONS][number];

export const MOBILE_CLIENT_CONTROL_OPTION_LABELS = {
  locale: "mobile.prefs.locale",
  "12-hour": "mobile.prefs.12h",
  "24-hour": "mobile.prefs.24h",
  label: "mobile.prefs.label",
  bars: "mobile.prefs.bars",
  "red-green": "mobile.prefs.red-green",
  "blue-orange": "mobile.prefs.blue-orange",
} as const satisfies Record<MobileClientControlOption, InterfaceMessageKey>;

export function mobileClientControlValue<Key extends MobileClientControlKey>(
  preferences: Partial<Record<Key, unknown>> | undefined,
  key: Key,
) {
  return preferences?.[key] ?? MOBILE_CLIENT_PREFERENCE_DEFAULTS[key];
}
