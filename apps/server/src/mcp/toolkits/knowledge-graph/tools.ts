import { OrchestratorMcpFailure } from "@t3tools/contracts";
import {
  KnowledgeGraphOperationError,
  KnowledgeGraphQueryBatchInput,
  KnowledgeGraphQueryResultV1,
  WorkspaceContextUnavailableError,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SchemaParser from "effect/SchemaParser";
import * as SchemaTransformation from "effect/SchemaTransformation";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as KnowledgeGraphRuntime from "../../../knowledge-graph/runtime/KnowledgeGraphRuntime.ts";

const queryParseOptions = { onExcessProperty: "error" } as const;
const decodeQueryParameters = SchemaParser.decodeUnknownEffect(
  KnowledgeGraphQueryBatchInput,
  queryParseOptions,
);

// Toolkit supplies no parse options, so the codec must enforce the same
// strict boundary advertised by its JSON schema before invoking the handler.
const KnowledgeGraphQueryParameters = Schema.declareConstructor<
  KnowledgeGraphQueryBatchInput,
  typeof KnowledgeGraphQueryBatchInput.Encoded
>()(
  [KnowledgeGraphQueryBatchInput],
  () => (input, _ast, options) =>
    decodeQueryParameters(input, { ...options, ...queryParseOptions }),
  {
    toCodecJson: () =>
      Schema.link<KnowledgeGraphQueryBatchInput>()(
        Schema.Json.check(
          Schema.makeFilter(Schema.is(KnowledgeGraphQueryBatchInput), {
            toJsonSchema: () =>
              Schema.toJsonSchemaDocument(KnowledgeGraphQueryBatchInput, queryParseOptions).schema,
          }),
        ),
        SchemaTransformation.transformEffect<KnowledgeGraphQueryBatchInput, Schema.Json>({
          decode: (input, options) =>
            decodeQueryParameters(input, { ...options, ...queryParseOptions }),
          encode: (input) => Effect.succeed(input),
        }),
      ),
  },
);

export const KnowledgeGraphQueryTool = Tool.make("knowledge_graph_query", {
  description:
    "Read this chat’s project graph. Batch overview, search, node, neighbors, path, task, feature, trace, impact, similar, tests, conventions, history, changes, architecture or gaps. Follow nextCursor for more. Check source evidence and freshness. Inferred links do not prove execution.",
  parameters: KnowledgeGraphQueryParameters,
  success: KnowledgeGraphQueryResultV1,
  failure: Schema.Union([
    OrchestratorMcpFailure,
    Schema.Union([KnowledgeGraphOperationError, WorkspaceContextUnavailableError]),
  ]),
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    KnowledgeGraphRuntime.KnowledgeGraphRuntime,
  ],
})
  .annotate(Tool.Title, "Query project Knowledge Graph")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hasThreadCapability("workspace"));

export const KnowledgeGraphToolkit = Toolkit.make(KnowledgeGraphQueryTool);
