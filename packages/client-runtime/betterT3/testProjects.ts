const rendererTests = [
  "src/visualizations/renderer/runtime.test.ts",
  "src/visualizations/visualization.acceptance.test.ts",
];
const assetTests = ["src/visualizations/visualization.assets.test.ts"];
// pnpm can resolve Effect's wrapper through another Vite+ peer instance.
// Evaluate it in each active runner so its suite context is initialized there.
const testServer = { deps: { inline: ["@effect/vitest"] } };

/** Upstream's test settings as one project, next to the renderer and asset tests with their own environment. */
export function betterT3TestProjects(test: {
  readonly environment: "node";
  readonly include: Array<string>;
  readonly setupFiles: Array<string>;
}) {
  const { setupFiles } = test;
  return {
    projects: [
      {
        test: {
          name: "client-runtime",
          server: testServer,
          ...test,
          exclude: [...rendererTests, ...assetTests],
        },
      },
      {
        test: {
          name: "client-runtime-renderers",
          server: testServer,
          environment: "jsdom",
          include: rendererTests,
          setupFiles,
          testTimeout: 15_000,
        },
      },
      {
        test: {
          name: "client-runtime-assets",
          server: testServer,
          environment: "node",
          include: assetTests,
          setupFiles,
          testTimeout: 30_000,
          hookTimeout: 30_000,
        },
      },
    ],
  };
}
