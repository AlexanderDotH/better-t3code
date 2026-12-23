import { type CodexSettings, type ServerProvider, TextGenerationError } from "@t3tools/contracts";
import type { Operation, Request } from "@t3tools/provider-core/server/textGenerationOperations";
import { readCustomModelEntries } from "@t3tools/shared/model";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";

import { codexMessageResetAt, codexTimeZone } from "../../provider/codexUsageLimits.ts";

type AgentAppRequest = Request<Schema.Top>["agentApp"];

const CODEX_MODEL_REFUSED =
  /model[^\n]*(?:is not supported|does not exist|not found|do not have access)/i;
const CODEX_SIGNED_OUT = /\b401\b|unauthorized|not logged in|(?:sign|log) ?in again/i;

/** Reads only Codex's own final `ERROR:` line: the output before it repeats the prompt. */
function codexFailureReason(
  output: string,
  failedAt: DateTime.DateTime,
  zone: DateTime.TimeZone,
): Pick<TextGenerationError, "reason" | "retryAt"> {
  const error = output.split("\n").findLast((line) => line.startsWith("ERROR: "));
  if (error === undefined) return {};
  if (/usage limit|rate limit|\b429\b/i.test(error)) {
    const resetAt = codexMessageResetAt(error, failedAt, zone);
    return {
      reason: "rate-limited",
      ...(resetAt === null ? {} : { retryAt: Date.parse(resetAt) }),
    };
  }
  if (CODEX_MODEL_REFUSED.test(error)) return { reason: "model-unavailable" };
  return CODEX_SIGNED_OUT.test(error) ? { reason: "entitlement" } : {};
}

/** Why an app job cannot run with this model or account now, when Codex says so. */
export const betterT3CodexFailure = Effect.fn("betterT3CodexFailure")(function* (
  operation: Operation,
  output: string,
  environment: NodeJS.ProcessEnv,
) {
  return operation === "runAgentApp"
    ? codexFailureReason(output, yield* DateTime.now, codexTimeZone(environment))
    : {};
});

/** An app that names its model must not run on the replacement other operations fall back to. */
export const requireBetterT3CodexModel = Effect.fn("requireBetterT3CodexModel")(function* (input: {
  readonly operation: Operation;
  readonly agentApp: AgentAppRequest;
  readonly requestedModel: string;
  readonly models: ServerProvider["models"];
  readonly customModels: CodexSettings["customModels"];
}) {
  const { models, requestedModel } = input;
  if (
    input.agentApp?.exactModel &&
    // Right after a start nothing is listed yet; Codex itself then refuses a model it lacks.
    models.some((candidate) => !candidate.isCustom) &&
    ![...models, ...readCustomModelEntries(input.customModels)].some(
      (candidate) => candidate.slug === requestedModel,
    )
  ) {
    return yield* new TextGenerationError({
      operation: input.operation,
      detail: `Codex does not offer the model ${requestedModel} to this account.`,
      reason: "model-unavailable",
    });
  }
});

/** An app job may search the web; it never gets a shell, files, other agents or memories. */
export const betterT3CodexAppJobArgs = (
  operation: Operation,
  agentApp: AgentAppRequest,
): ReadonlyArray<string> =>
  operation === "runAgentApp"
    ? [
        `web_search="${agentApp?.webSearch === false ? "disabled" : "live"}"`,
        "features.shell_tool=false",
        "features.unified_exec=false",
        "features.view_image=false",
        "features.multi_agent=false",
        "features.multi_agent_v2=false",
        "features.memories=false",
        "features.js_repl=false",
        "project_doc_max_bytes=0",
      ].flatMap((setting) => ["--config", setting])
    : [];
