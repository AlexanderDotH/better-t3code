import { useAtomValue } from "@effect/atom-react";
import {
  AuthOrchestrationOperateScope,
  EnvironmentId,
  type ThreadAiSearchMatch,
  type ThreadAiSearchUpdate,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { AsyncResult, Atom } from "effect/reactivity";

import { useEnvironments } from "./environments";
import { orchestrationEnvironment } from "./orchestration";
import { useEnvironmentsWithScope } from "./session";

export type ThreadAiSearchStage = "planning" | "searching" | "ranking" | "done";

export interface EnvironmentThreadAiSearchMatch extends ThreadAiSearchMatch {
  readonly environmentId: EnvironmentId;
}

export interface ThreadAiSearchState {
  /** The least advanced stage among the environments still searching. */
  readonly stage: ThreadAiSearchStage;
  readonly queries: ReadonlyArray<string>;
  /** Each environment's ranking, interleaved so every machine's best match leads. */
  readonly matches: ReadonlyArray<EnvironmentThreadAiSearchMatch>;
  /** Why the model was not used, from the first environment that skipped it. */
  readonly skippedDetail: string | null;
  /** Every environment failed, so there is no answer at all. */
  readonly failed: boolean;
}

const STAGES: ReadonlyArray<ThreadAiSearchStage> = ["planning", "searching", "ranking", "done"];
const EMPTY_STATE: ThreadAiSearchState = {
  stage: "done",
  queries: [],
  matches: [],
  skippedDetail: null,
  failed: false,
};
const EMPTY_ATOM = Atom.make(EMPTY_STATE).pipe(Atom.withLabel("web-thread-ai-search:empty"));

const AiSearchKey = Schema.fromJsonString(
  Schema.Tuple([Schema.Array(EnvironmentId), Schema.String]),
);
const decodeKey = Schema.decodeUnknownOption(AiSearchKey);

function combineThreadAiSearch(
  runs: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly result: AsyncResult.AsyncResult<ThreadAiSearchUpdate, unknown>;
  }>,
): ThreadAiSearchState {
  let stage = STAGES.length - 1;
  const queries = new Set<string>();
  const rankings: EnvironmentThreadAiSearchMatch[][] = [];
  let skippedDetail: string | null = null;
  let failures = 0;
  for (const { environmentId, result } of runs) {
    if (AsyncResult.isFailure(result)) {
      failures += 1;
      continue;
    }
    const update = AsyncResult.isSuccess(result) ? result.value : null;
    stage = Math.min(
      stage,
      STAGES.indexOf(
        update === null ? "planning" : update._tag === "progress" ? update.stage : "done",
      ),
    );
    for (const query of update?.queries ?? []) queries.add(query);
    if (update?._tag !== "result") continue;
    rankings.push(update.matches.map((match) => ({ ...match, environmentId })));
    if (update.skipped !== undefined) skippedDetail ??= update.skipped.detail;
  }
  const longest = Math.max(0, ...rankings.map((ranking) => ranking.length));
  return {
    stage: STAGES[stage]!,
    queries: [...queries],
    matches: Array.from({ length: longest }, (_, rank) =>
      rankings.flatMap((ranking) => ranking[rank] ?? []),
    ).flat(),
    skippedDetail,
    failed: runs.length > 0 && failures === runs.length,
  };
}

const threadAiSearchAtom = Atom.family((key: string) =>
  Atom.make((get): ThreadAiSearchState => {
    const decoded = decodeKey(key);
    if (Option.isNone(decoded)) return EMPTY_STATE;
    const [environmentIds, description] = decoded.value;
    return combineThreadAiSearch(
      environmentIds.map((environmentId) => ({
        environmentId,
        result: get(
          orchestrationEnvironment.threadAiSearch({ environmentId, input: { description } }),
        ),
      })),
    );
  }).pipe(Atom.withLabel("web-thread-ai-search")),
);

/** Connected environments that answer the AI search and let this client spend their model. */
export function useThreadAiSearchEnvironmentIds(): ReadonlyArray<EnvironmentId> {
  const { environments } = useEnvironments();
  const capable = environments.filter(
    (environment) =>
      environment.connection.phase === "connected" &&
      environment.serverConfig?.environment.capabilities.threadAiSearch === true,
  );
  const permitted = useEnvironmentsWithScope(capable, AuthOrchestrationOperateScope);
  return capable
    .map((environment) => environment.environmentId)
    .filter((environmentId) => permitted.has(environmentId));
}

/**
 * The AI search for `description` on every environment, while mounted; `null` runs nothing.
 * Changing the description or unmounting stops the runs on the servers.
 */
export function useThreadAiSearch(
  environmentIds: ReadonlyArray<EnvironmentId>,
  description: string | null,
): ThreadAiSearchState | null {
  const key =
    description === null || environmentIds.length === 0
      ? null
      : JSON.stringify([
          environmentIds.toSorted((left, right) => left.localeCompare(right)),
          description,
        ]);
  const state = useAtomValue(key === null ? EMPTY_ATOM : threadAiSearchAtom(key));
  return key === null ? null : state;
}
