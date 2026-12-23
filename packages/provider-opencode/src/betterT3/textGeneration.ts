import type * as Schema from "effect/Schema";
import type { Request } from "@t3tools/provider-core/server/textGenerationOperations";

type GenerationRequest = Request<Schema.Top>;

/**
 * App jobs rest on OpenCode's permissions: everything is denied but reading inside the job's own
 * empty folder, and a user-defined agent, which can bring tools and permissions, is not used.
 */
export const isBetterT3AppJob = (request: Pick<GenerationRequest, "operation">) =>
  request.operation === "runAgentApp";

export const betterT3ReadPattern = (request: Pick<GenerationRequest, "operation" | "cwd">) =>
  isBetterT3AppJob(request) ? `${request.cwd.replace(/[\\/]+$/, "")}/*` : "*";

export const betterT3PromptText = (
  request: Pick<GenerationRequest, "prompt" | "promptWithImages">,
  images: ReadonlyArray<unknown>,
) => (images.length > 0 ? (request.promptWithImages ?? request.prompt) : request.prompt);
