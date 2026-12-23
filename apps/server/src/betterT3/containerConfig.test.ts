import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as NetService from "@t3tools/shared/Net";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import { resolveServerConfig } from "../cli/config.ts";

it.layer(NodeServices.layer)("cli config resolution", (it) => {
  it.effect("uses the advertised origin without changing the container bind host", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-cli-container-" });
      const config = yield* resolveServerConfig(
        {
          mode: Option.some("web"),
          port: Option.some(3773),
          host: Option.some("0.0.0.0"),
          baseDir: Option.some(baseDir),
          cwd: Option.none(),
          devUrl: Option.none(),
          noBrowser: Option.none(),
          bootstrapFd: Option.none(),
          autoBootstrapProjectFromCwd: Option.none(),
          logWebSocketEvents: Option.none(),
          tailscaleServeEnabled: Option.none(),
          tailscaleServePort: Option.none(),
          lan: Option.none(),
        },
        Option.none(),
        { prepareDirectories: false },
      ).pipe(
        Effect.provide(
          Layer.merge(
            NetService.layer,
            ConfigProvider.layer(
              ConfigProvider.fromEnv({
                env: {
                  T3CODE_DEPLOYMENT: "container",
                  T3CODE_ADVERTISED_URL: "https://code.example.test/proxy?ignored=1",
                },
              }),
            ),
          ),
        ),
      );
      expect(config.deploymentKind).toBe("container");
      expect(config.host).toBe("0.0.0.0");
      expect(config.advertisedUrl?.href).toBe("https://code.example.test/");
    }),
  );
});
