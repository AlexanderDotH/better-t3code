#!/usr/bin/env node
// @effect-diagnostics nodeBuiltinImport:off
import * as NodeUtil from "node:util";
import * as NodePlatformCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { CodexSettings, ProviderInstanceId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as CodexTextGeneration from "../../apps/server/src/textGeneration/CodexTextGeneration.ts";
import * as ProcessRunner from "../../apps/server/src/processRunner.ts";
import * as ServerConfig from "../../apps/server/src/config.ts";
import { threadSearchEvaluationCases } from "./cases.ts";
import { gradeThreadSearchPlan, gradeThreadSearchRanking } from "./grade.ts";

const { values } = NodeUtil.parseArgs({
  options: {
    model: { type: "string" },
    case: { type: "string", multiple: true },
    out: { type: "string" },
  },
});
if (!values.model || !values.out)
  throw new Error("Use --model <configured-model> --out <directory>.");
for (const id of values.case ?? []) {
  if (!threadSearchEvaluationCases.some((fixture) => fixture.id === id)) {
    throw new Error(`Unknown case id: ${id}.`);
  }
}
const model = values.model;
const outputDirectory = values.out;
const decodeSettings = Schema.decodeUnknownEffect(CodexSettings);
const encodeReport = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

await Effect.runPromise(
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const cwd = yield* fs.makeTempDirectoryScoped({ prefix: "t3-thread-search-evaluation-" });
    const generation = yield* CodexTextGeneration.makeCodexTextGeneration(
      yield* decodeSettings({}),
    );
    const modelSelection = { instanceId: ProviderInstanceId.make("codex"), model };
    const results = [];
    for (const fixture of threadSearchEvaluationCases) {
      if (values.case?.length && !values.case.includes(fixture.id)) continue;
      const plan = yield* generation.planThreadSearch({
        cwd,
        description: fixture.description,
        today: fixture.today,
        modelSelection,
      });
      const ranking = yield* generation.rankThreadSearch({
        cwd,
        description: fixture.description,
        today: fixture.today,
        candidates: fixture.candidates,
        modelSelection,
      });
      const ids = ranking.matches.map((match) => match.id);
      results.push({
        id: fixture.id,
        queries: plan.queries,
        planPassed: gradeThreadSearchPlan(plan.queries, fixture.expectedTerms),
        ranking: ranking.matches,
        rankingPassed: gradeThreadSearchRanking(ids, fixture.expectedFirst),
      });
    }
    yield* fs.makeDirectory(outputDirectory, { recursive: true });
    yield* fs.writeFileString(
      path.join(outputDirectory, "results.json"),
      yield* encodeReport(results),
    );
    const passed = results.filter((result) => result.planPassed && result.rankingPassed).length;
    yield* Effect.log(`${passed} of ${results.length} cases passed. Details in results.json.`);
  }).pipe(
    Effect.provide(
      ProcessRunner.layer.pipe(
        Layer.provideMerge(
          ServerConfig.layerTest(process.cwd(), { prefix: "t3-thread-search-evaluation-state-" }),
        ),
        Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodePlatformCrypto.layer)),
      ),
    ),
    Effect.scoped,
  ),
);
