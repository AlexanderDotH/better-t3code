import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { codexModelContextWindows, enrichCodexModelsFromCatalog } from "./CodexContextWindow.ts";
import { codexPersistentTurnBudgets, writeCodexPersistentCatalog } from "./CodexPersistentMode.ts";

const catalog = JSON.stringify({
  models: [
    {
      slug: "gpt-test",
      context_window: 272_000,
      max_context_window: 872_000,
      effective_context_window_percent: 95,
      model_messages: {
        instructions_template: "Keep me",
        persistent_instructions:
          "Overview\n\nThe system-provided deadline refreshes every 12 hours, so keep working.\n\nMisc",
        persistent_turn_budget: {
          instructions: "Use your 24-hour time budget fully.",
          deadline_template: "The task deadline is {{ deadline }}.",
          budget_seconds: 86_400,
          refresh_interval_seconds: 43_200,
        },
      },
    },
    { slug: "invalid", context_window: 272_000, max_context_window: 16_384 },
    { slug: "incomplete", context_window: 272_000 },
  ],
});

it("ignores malformed native context metadata without discarding valid models", () => {
  assert.deepEqual(
    [...codexModelContextWindows(catalog)],
    [["gpt-test", { defaultTokens: 272_000, maxTokens: 872_000, effectivePercent: 95 }]],
  );
  assert.equal(codexModelContextWindows("invalid JSON").size, 0);
});

it.effect(
  "enriches discovered Codex models from the refreshed native catalog without losing their options",
  () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const codexHome = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-codex-context-" });
      const models = [
        {
          slug: "gpt-test",
          name: "GPT Test",
          isCustom: false,
          capabilities: {
            optionDescriptors: [
              {
                id: "reasoningEffort",
                type: "select" as const,
                label: "Reasoning",
                options: [
                  { id: "high", label: "High" },
                  { id: "persistent", label: "Persistent" },
                ],
              },
            ],
          },
        },
      ];
      assert.deepEqual(yield* enrichCodexModelsFromCatalog(models, codexHome), models);
      yield* fileSystem.writeFileString(path.join(codexHome, "models_cache.json"), catalog);
      const enriched = yield* enrichCodexModelsFromCatalog(models, codexHome);
      assert.deepEqual(enriched[0]?.capabilities?.contextWindow, {
        defaultTokens: 272_000,
        maxTokens: 872_000,
        effectivePercent: 95,
      });
      const options = enriched[0]?.capabilities?.optionDescriptors;
      assert.deepEqual(options?.[0], models[0]?.capabilities.optionDescriptors[0]);
      const context = options?.find((option) => option.id === "contextWindow");
      assert.equal(context?.type, "select");
      if (context?.type === "select") {
        assert.equal(context.currentValue, "default");
        assert.isTrue(context.options.some((option) => option.id === "872000"));
      }
      const budget = options?.find((option) => option.id === "persistentBudget");
      const renewal = options?.find((option) => option.id === "persistentRenewal");
      assert.deepInclude(budget?.type === "select" ? budget.options : [], {
        id: "default",
        label: "24 hours",
        isDefault: true,
      });
      assert.deepInclude(renewal?.type === "select" ? renewal.options : [], {
        id: "default",
        label: "Every 12 hours",
        isDefault: true,
      });
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect("writes a Codex catalog whose persistent-mode prompts match the chosen budget", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const codexHome = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-codex-persistent-" });
    const write = (override: { budgetSeconds?: number; renewalSeconds?: number }) =>
      writeCodexPersistentCatalog({
        codexHome,
        directory: path.join(codexHome, "catalogs"),
        instanceId: "codex/work",
        model: "gpt-test",
        override,
      });
    assert.isUndefined(yield* write({ budgetSeconds: 3_600 }));
    yield* fileSystem.writeFileString(path.join(codexHome, "models_cache.json"), catalog);

    const renewed = yield* fileSystem.readFileString(
      (yield* write({ budgetSeconds: 172_800, renewalSeconds: 3_600 })) ?? "",
    );
    assert.deepEqual(codexPersistentTurnBudgets(renewed).get("gpt-test"), {
      budgetSeconds: 172_800,
      renewalSeconds: 3_600,
    });
    assert.include(renewed, "Use your 48-hour time budget fully.");
    assert.include(renewed, "refreshes every 1 hour, so keep working.");
    assert.include(renewed, "Keep me");
    assert.equal(codexModelContextWindows(renewed).size, 1);

    // The default 12-hour renewal never comes within an 8-hour budget.
    const fixed = yield* fileSystem.readFileString((yield* write({ budgetSeconds: 28_800 })) ?? "");
    assert.include(fixed, "Use your 8-hour time budget fully.");
    assert.include(fixed, "deadline is final");
    assert.notInclude(fixed, "refreshes every");
  }).pipe(Effect.provide(NodeServices.layer)),
);
