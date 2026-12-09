import { DEFAULT_HOSTED_APP_URL } from "@t3tools/shared/connectAuth";
import { afterEach, expect, it, vi } from "vite-plus/test";

import appleAppSiteAssociation from "../web/public/.well-known/apple-app-site-association.json";
import assetLinks from "../web/public/.well-known/assetlinks.json";

// Keep config parsing independent of local env files and build credentials.
vi.mock("../../scripts/lib/public-config.ts", () => ({
  loadRepoEnv: () => ({ APP_VARIANT: process.env.APP_VARIANT }),
}));

afterEach(() => {
  vi.unstubAllEnvs();
});

async function loadConfig(variant: string | undefined) {
  vi.resetModules();
  vi.stubEnv("APP_VARIANT", variant);
  return (await import("./app.config.ts")).default;
}

it.each(["prod", ""])("rejects APP_VARIANT=%j before selecting production IDs", async (value) => {
  await expect(loadConfig(value)).rejects.toThrow(
    "APP_VARIANT must be development, preview, or production.",
  );
});

it.each([
  [undefined, "com.t3tools.t3code", "com.t3tools.bettert3code", "t3code"],
  ["production", "com.t3tools.t3code", "com.t3tools.bettert3code", "t3code"],
  ["development", "com.t3tools.t3code.dev", "com.t3tools.t3code.dev", "t3code-dev"],
  ["preview", "com.t3tools.t3code.preview", "com.t3tools.t3code.preview", "t3code-preview"],
])(
  "keeps upgrade and deep-link identity for APP_VARIANT=%j",
  async (value, iosId, androidId, scheme) => {
    const config = await loadConfig(value);
    expect(config.ios?.bundleIdentifier).toBe(iosId);
    expect(config.android?.package).toBe(androidId);
    expect(config.scheme).toBe(scheme);
    const host = new URL(DEFAULT_HOSTED_APP_URL).host;
    expect(config.ios?.associatedDomains).toContain(`applinks:${host}`);
    expect(appleAppSiteAssociation.applinks.details[0]?.appIDs).toContain(
      `${config.ios?.appleTeamId}.${iosId}`,
    );
    expect(config.android?.intentFilters?.[0]?.data).toEqual([
      { scheme: "https", host, pathPrefix: "/threads/" },
    ]);
    if (value === "development" || value === "preview") {
      expect(assetLinks.map((link) => link.target.package_name)).toContain(androidId);
    }
  },
);

it("retains local iOS connections without globally disabling transport security", async () => {
  const config = await loadConfig("production");
  expect(config.ios?.infoPlist?.NSAppTransportSecurity).toEqual({ NSAllowsLocalNetworking: true });
});

it("retains Android microphone permission alongside the photo picker", async () => {
  const config = await loadConfig("production");
  expect(config.plugins).toContainEqual([
    "expo-audio",
    expect.objectContaining({ recordAudioAndroid: true }),
  ]);
  expect(config.plugins).toContainEqual([
    "expo-image-picker",
    expect.objectContaining({ microphonePermission: expect.any(String) }),
  ]);
});

it("registers the Android activity plugins in reverse execution order", async () => {
  const config = await loadConfig("production");
  expect(config.orientation).toBe("portrait");
  expect(config.android?.predictiveBackGestureEnabled).toBe(true);
  expect(
    config.plugins?.filter(
      (plugin) => typeof plugin === "string" && plugin.includes("withAndroid"),
    ),
  ).toEqual([
    "./plugins/withAndroidNetworkSecurityConfig.cjs",
    "./plugins/withAndroidGradleHeap.cjs",
    "./plugins/withAndroidInputBackground.cjs",
    "./plugins/withAndroidModernPopupMenu.cjs",
    "./plugins/withAndroidModernAlertDialog.cjs",
    "./plugins/withAndroidPredictiveBackCompat.cjs",
    "./plugins/withAndroidWindowDisplayMetrics.cjs",
    "./plugins/withAndroidTabletOrientation.cjs",
    "./plugins/withAndroidFreshLaunchIntent.cjs",
  ]);
});
