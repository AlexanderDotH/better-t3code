import { msg } from "gt-i18n";

export const MAC_PERMISSION_SETTINGS_URLS = {
  microphone: "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone",
  "screen-recording":
    "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture",
  accessibility: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility",
  "full-disk-access":
    "x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Privacy_AllFiles",
};

// Only permissions that accept dropping an app onto the settings pane use the drag helper.
export type MacPermission = Exclude<keyof typeof MAC_PERMISSION_SETTINGS_URLS, "microphone">;

export const MAC_PERMISSION_SETUP_TITLES: Record<MacPermission, string> = {
  "screen-recording": msg("Set up Screen Recording"),
  accessibility: msg("Set up Accessibility"),
  "full-disk-access": msg("Set up Full Disk Access"),
};
