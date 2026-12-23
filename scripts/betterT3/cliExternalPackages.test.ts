import { assert, describe, it } from "@effect/vitest";

import serverPackageJson from "../../apps/server/package.json" with { type: "json" };
import { selectCliRuntimeExternalDependencies } from "../lib/cli-external-packages.ts";

describe("selectCliRuntimeExternalDependencies", () => {
  it("keeps only runtime-external dependency roots for the Windows sidecar", () => {
    assert.deepStrictEqual(
      selectCliRuntimeExternalDependencies({
        "@ff-labs/fff-node": "2.0.0",
        effect: "3.0.0",
        "node-pty": "4.0.0",
      }),
      {
        "@ff-labs/fff-node": "2.0.0",
        "node-pty": "4.0.0",
      },
    );
  });

  it("selects every external root declared by the server", () => {
    assert.deepStrictEqual(
      Object.keys(selectCliRuntimeExternalDependencies(serverPackageJson.dependencies)).sort(),
      [
        "@breezystack/lamejs",
        "@cursor/sdk",
        "@ff-labs/fff-node",
        "ffi-rs",
        "koffi",
        "node-pty",
        "playwright-core",
        "speech-rule-engine",
        "transcribe-cpp",
        "undici",
        "zod",
      ],
    );
  });
});
