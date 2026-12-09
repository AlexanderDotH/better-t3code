import "vite-plus/test/config";
import { defineConfig } from "vite-plus";

const setupFiles = ["../shared/src/testing/longTempDir.ts", "../shared/src/testing/providerEnv.ts"];
const rendererTests = [
  "src/visualizations/renderer/runtime.test.ts",
  "src/visualizations/visualization.acceptance.test.ts",
];
const assetTests = ["src/visualizations/visualization.assets.test.ts"];
// pnpm can resolve Effect's wrapper through another Vite+ peer instance.
// Evaluate it in each active runner so its suite context is initialized there.
const testServer = { deps: { inline: ["@effect/vitest"] } };

export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    setupFiles: [
      "../shared/src/testing/longTempDir.ts",
      "../shared/src/testing/providerEnv.ts",
      "../shared/src/testing/gitEnv.ts",
    ],
  },
});
