import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodePath from "@effect/platform-node/NodePath";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import * as DesktopAppIdentity from "../app/DesktopAppIdentity.ts";
import * as DesktopAssets from "../app/DesktopAssets.ts";
import * as DesktopConfig from "../app/DesktopConfig.ts";
import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import * as DesktopState from "../app/DesktopState.ts";
import * as DesktopBackendConfiguration from "../backend/DesktopBackendConfiguration.ts";
import * as DesktopServerExposure from "../backend/DesktopServerExposure.ts";
import * as ElectronApp from "../electron/ElectronApp.ts";
import * as DesktopAppSettings from "../settings/DesktopAppSettings.ts";
import * as DesktopShellEnvironment from "../shell/DesktopShellEnvironment.ts";
import * as DesktopWslEnvironment from "../wsl/DesktopWslEnvironment.ts";
import * as DesktopWslServerTree from "../wsl/DesktopWslServerTree.ts";

// A second installed app, such as the test build, must not touch the main app's data: it gets its
// own home for the server's database and its own Chromium profile. Both come from the environment
// of the packaged app, with no development server involved.
const TEST_HOME = "/Users/alice/t3-test-home";
const TEST_PROFILE = "t3code-test-profile";

const layerPackagedEnvironment = (platform: NodeJS.Platform, env: Record<string, string>) =>
  DesktopEnvironment.layer({
    dirname: "/Applications/Test.app/Contents/Resources/app.asar/apps/desktop/dist-electron",
    homeDirectory: "/Users/alice",
    platform,
    processArch: "arm64",
    appVersion: "1.2.3",
    appPath: "/Applications/Test.app/Contents/Resources/app.asar",
    isPackaged: true,
    resourcesPath: "/Applications/Test.app/Contents/Resources",
    runningUnderArm64Translation: false,
  }).pipe(
    Layer.provide(
      Layer.mergeAll(NodeServices.layer, NodePath.layerPosix, DesktopConfig.layerTest(env)),
    ),
  );

const resolveProfilePath = (platform: NodeJS.Platform, env: Record<string, string>) =>
  Effect.gen(function* () {
    const identity = yield* DesktopAppIdentity.DesktopAppIdentity;
    return yield* identity.resolveUserDataPath;
  }).pipe(
    Effect.provide(
      DesktopAppIdentity.layer.pipe(
        Layer.provide(NodePath.layerPosix),
        Layer.provide(FileSystem.layerNoop({ exists: () => Effect.succeed(false) })),
        Layer.provide(Layer.mock(DesktopAssets.DesktopAssets, {})),
        Layer.provide(Layer.mock(ElectronApp.ElectronApp, {})),
        Layer.provide(layerPackagedEnvironment(platform, env)),
      ),
    ),
  );

const resolvePackagedBackend = (env: Record<string, string>) =>
  Effect.gen(function* () {
    const environment = yield* DesktopEnvironment.DesktopEnvironment;
    const configuration = yield* DesktopBackendConfiguration.DesktopBackendConfiguration;
    return { environment, backend: yield* configuration.resolvePrimary };
  }).pipe(
    Effect.provide(
      DesktopBackendConfiguration.layer.pipe(
        Layer.provide(
          Layer.mock(DesktopShellEnvironment.DesktopShellEnvironment, {
            installIntoProcess: Effect.succeed(true),
            awaitDiscovery: Effect.succeed(true),
            awaitUserShellDiscovery: Effect.succeed(true),
            discoveryFinished: Effect.succeed(true),
            updates: Stream.empty,
          }),
        ),
        Layer.provide(DesktopState.layer),
        Layer.provideMerge(
          Layer.mock(DesktopServerExposure.DesktopServerExposure, {
            backendConfig: Effect.succeed({
              port: 4888,
              bindHost: "127.0.0.1",
              httpBaseUrl: new URL("http://127.0.0.1:4888"),
              tailscaleServeEnabled: false,
              tailscaleServePort: 8443,
            }),
          }),
        ),
        Layer.provideMerge(DesktopAppSettings.layerTest()),
        Layer.provideMerge(DesktopWslEnvironment.layerTest()),
        Layer.provideMerge(DesktopWslServerTree.layerTest()),
        Layer.provideMerge(layerPackagedEnvironment("darwin", env)),
        Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
      ),
    ),
  );

describe("desktop profile of a packaged app", () => {
  it.effect.each([
    { platform: "darwin", appData: "/Users/alice/Library/Application Support" },
    { platform: "linux", appData: "/Users/alice/.config" },
  ] as const)(
    "keeps the Chromium profile in the folder T3CODE_DESKTOP_USER_DATA_DIR_NAME names on $platform",
    ({ platform, appData }) =>
      Effect.gen(function* () {
        const named = yield* resolveProfilePath(platform, {
          T3CODE_DESKTOP_USER_DATA_DIR_NAME: TEST_PROFILE,
        });
        const standard = yield* resolveProfilePath(platform, {});

        assert.equal(named, `${appData}/${TEST_PROFILE}`);
        assert.equal(standard, `${appData}/t3code-v2`);
      }),
  );

  it.effect("keeps its state under T3CODE_HOME and starts its server on that home", () =>
    Effect.gen(function* () {
      const { environment, backend } = yield* resolvePackagedBackend({ T3CODE_HOME: TEST_HOME });

      assert.equal(environment.baseDir, TEST_HOME);
      assert.equal(environment.stateDir, `${TEST_HOME}/userdata`);
      assert.equal(environment.serverSettingsPath, `${TEST_HOME}/userdata/settings.json`);
      assert.equal(backend.bootstrap.t3Home, TEST_HOME);
      // The server reads its home from the bootstrap alone, never from an inherited variable.
      assert.isUndefined(backend.env.T3CODE_HOME);
    }),
  );

  it.effect("uses the standard home only when no T3CODE_HOME is given", () =>
    Effect.gen(function* () {
      const { environment, backend } = yield* resolvePackagedBackend({});

      assert.equal(environment.stateDir, "/Users/alice/.t3/userdata");
      assert.equal(backend.bootstrap.t3Home, "/Users/alice/.t3");
    }),
  );
});
