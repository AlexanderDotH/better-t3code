import "vite-plus/test/config";
import { defineConfig } from "vite-plus";
import { betterT3TestProjects } from "./betterT3/testProjects.ts";

export default defineConfig({
  test: betterT3TestProjects({
    environment: "node",
    include: ["src/**/*.test.ts"],
    setupFiles: [
      "../shared/src/testing/longTempDir.ts",
      "../shared/src/testing/providerEnv.ts",
      "../shared/src/testing/gitEnv.ts",
    ],
  }),
});
