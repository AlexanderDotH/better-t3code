import { TextGenerationError } from "@t3tools/contracts";
import type { Operation, Request } from "@t3tools/provider-core/server/textGenerationOperations";
import { imageMimeTypeFromBytes } from "@t3tools/shared/image";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

type AgentAppRequest = Request<Schema.Top>["agentApp"];

const ClaudeApiFailure = Schema.Struct({
  is_error: Schema.Literal(true),
  api_error_status: Schema.optionalKey(Schema.NullOr(Schema.Number)),
  result: Schema.optionalKey(Schema.String),
  errors: Schema.optionalKey(Schema.Array(Schema.String)),
});
const isClaudeApiFailure = Schema.is(ClaudeApiFailure);
const decodeJsonOption = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));

function claudeApiErrorStatus(stdout: string): number | null | undefined {
  const output = Option.getOrUndefined(decodeJsonOption(stdout));
  const messages: ReadonlyArray<unknown> = Array.isArray(output) ? output : [output];
  return messages.findLast(isClaudeApiFailure)?.api_error_status;
}

/** Why an app job cannot run with this model or account now, when Claude says so. */
export function betterT3ClaudeFailure(input: {
  readonly operation: Operation;
  readonly stdout: string;
  readonly detail: string;
  readonly imagesUnsupported: RegExp;
}): Pick<TextGenerationError, "reason"> {
  if (input.operation !== "runAgentApp") return {};
  if (input.imagesUnsupported.test(input.detail)) return { reason: "images-unsupported" };
  switch (claudeApiErrorStatus(input.stdout)) {
    case 429:
      return { reason: "rate-limited" };
    case 404:
      return { reason: "model-unavailable" };
    case 401:
    case 403:
      return { reason: "entitlement" };
    default:
      if (/hit your .*limit|limit reached/i.test(input.detail)) return { reason: "rate-limited" };
      return /run \/login/i.test(input.detail) ? { reason: "entitlement" } : {};
  }
}

/** Every other operation goes on without its images; an app would describe pictures nobody saw. */
export const betterT3ClaudeAppPictures = Effect.fn("betterT3ClaudeAppPictures")(function* (input: {
  readonly operation: Operation;
  readonly agentApp: AgentAppRequest;
  readonly isTextOnly: boolean;
  readonly fileSystem: FileSystem.FileSystem;
}) {
  const imagePaths = input.agentApp?.imagePaths ?? [];
  if (input.isTextOnly && imagePaths.length > 0) {
    return yield* new TextGenerationError({
      operation: input.operation,
      detail: "This model cannot look at pictures.",
      reason: "images-unsupported",
    });
  }
  return yield* Effect.forEach(imagePaths, (imagePath) =>
    input.fileSystem.readFile(imagePath).pipe(
      Effect.map((bytes) => ({
        type: "image" as const,
        source: {
          type: "base64" as const,
          media_type: imageMimeTypeFromBytes(bytes) ?? "image/png",
          data: Buffer.from(bytes).toString("base64"),
        },
      })),
      Effect.mapError(
        (cause) =>
          new TextGenerationError({
            operation: input.operation,
            detail: "Could not read an app's picture.",
            cause,
          }),
      ),
    ),
  );
});

/** An organization's managed servers cannot be switched off for one run, so an app must not start. */
export const requireBetterT3IsolatedMcp = Effect.fn("requireBetterT3IsolatedMcp")(function* (
  operation: Operation,
  managedMcpConfig: boolean,
) {
  if (operation === "runAgentApp" && managedMcpConfig) {
    return yield* new TextGenerationError({
      operation,
      detail: "App jobs require an isolated MCP configuration.",
    });
  }
});

/** The tools of a run that answers without looking at the checkout: none, or web search for an app. */
export const betterT3ClaudeAnswerTools = (
  operation: Operation,
  agentApp: AgentAppRequest,
): ReadonlyArray<string> =>
  operation === "runAgentApp" && agentApp?.webSearch !== false
    ? ["--tools", "WebSearch", "--allowedTools", "WebSearch"]
    : ["--tools", ""];
