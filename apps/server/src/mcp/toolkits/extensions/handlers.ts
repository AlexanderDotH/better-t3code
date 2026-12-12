import { OrchestratorMcpFailure } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import * as Effect from "effect/Effect";
import { Extensions } from "../../../extensions/Extensions.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { ExtensionsToolkit } from "./tools.ts";

const encode = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
export const layer = McpToolAccess.toLayer(ExtensionsToolkit, {
  t3_extension: McpToolAccess.writesEnvironment((input, check) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.requireThreadScope(
        yield* McpInvocationContext.McpInvocationContext,
        "Extension tools",
      );
      const { threadId } = scope.thread;
      const extensions = yield* Extensions;
      yield* check;
      const failure = (error: { message: string }) =>
        new OrchestratorMcpFailure({ code: "invalid_request", message: error.message });
      if (!input.action) {
        const tools = yield* extensions.tools(threadId).pipe(Effect.mapError(failure));
        return { text: encode(tools) };
      }
      const reply = yield* extensions
        .command({ ...input, op: "action", threadId }, true)
        .pipe(Effect.mapError(failure));
      return { text: encode(reply).slice(0, 32000) };
    }),
  ),
});
