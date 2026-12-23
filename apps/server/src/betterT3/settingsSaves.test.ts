import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { resolveBetterT3FeatureFlag, type ServerSettings } from "@t3tools/contracts";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as ServerSettingsModule from "../serverSettings.ts";

const layerInstallation = ServerSecretStore.layer.pipe(
  Layer.provideMerge(ManagedPolicy.layerTest()),
  Layer.provideMerge(SqlitePersistence.layerMemory),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "t3code-settings-saves-" })),
  Layer.provideMerge(Layer.merge(NodeServices.layer, NodeCrypto.layer)),
);

const onStartedServer = <A, E, R>(
  use: (settings: ServerSettingsModule.ServerSettingsService["Service"]) => Effect.Effect<A, E, R>,
) =>
  ServerSettingsModule.ServerSettingsService.pipe(
    Effect.flatMap(use),
    Effect.provide(Layer.fresh(ServerSettingsModule.layer)),
  );

const switches = ({ betterT3Environment }: ServerSettings) => ({
  installation: betterT3Environment.initialization,
  adaptiveAdmission: resolveBetterT3FeatureFlag(betterT3Environment, "resource.adaptiveAdmission"),
  fetch: resolveBetterT3FeatureFlag(betterT3Environment, "agent.fetch"),
});

it.effect("finishes two saves at once and keeps the Better T3 switches after a restart", () =>
  Effect.gen(function* () {
    yield* onStartedServer((settings) =>
      Effect.all(
        [
          settings.updateSettings({ defaultAutoPull: true }),
          settings.updateSettings({ addProjectBaseDirectory: "/workspace" }),
        ],
        { concurrency: "unbounded" },
      ),
    );

    const untouched = yield* onStartedServer((settings) => settings.getSettings);
    assert.isTrue(untouched.defaultAutoPull);
    assert.equal(untouched.addProjectBaseDirectory, "/workspace");
    assert.deepEqual(switches(untouched), {
      installation: "clean-install",
      adaptiveAdmission: false,
      fetch: false,
    });

    yield* onStartedServer((settings) =>
      Effect.all(
        [
          settings.updateSettings({ betterT3Environment: { flags: { "agent.fetch": true } } }),
          settings.modifySettings((current) =>
            Effect.succeed({ ...current, defaultAutoPull: false }),
          ),
          settings.updateSettings({
            betterT3Environment: { flags: { "resource.adaptiveAdmission": true } },
          }),
        ],
        { concurrency: "unbounded" },
      ),
    );

    const changed = yield* onStartedServer((settings) => settings.getSettings);
    assert.isFalse(changed.defaultAutoPull);
    assert.equal(changed.addProjectBaseDirectory, "/workspace");
    assert.deepEqual(switches(changed), {
      installation: "clean-install",
      adaptiveAdmission: true,
      fetch: true,
    });
  }).pipe(Effect.provide(layerInstallation)),
);
