import * as Effect from "effect/Effect";

import { fromRunner, type Runner } from "../server/textGenerationOperations.ts";
import {
  AgentAppOutput,
  plainAgentAppRunner,
  type AgentAppTextRequest,
} from "./textGenerationOperations.ts";

/**
 * `fromRunner` for a runner that also answers app jobs, in the model's own words. Only for a runner
 * that never reaches a shell, files or MCP servers, see `plainAgentAppRunner`.
 */
export const fromBetterT3PlainRunner = (
  name: string,
  runner: Runner,
  options?: Parameters<typeof fromRunner>[2],
) => ({
  ...fromRunner(name, runner, options),
  runAgentApp: plainAgentAppRunner((request: AgentAppTextRequest) =>
    runner({ ...request, outputSchema: AgentAppOutput, agentApp: { plainReply: true } }).pipe(
      Effect.map((result) => result.text),
    ),
  ),
});
