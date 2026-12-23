import type { OpenCodeSettings, ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts";
import {
  makeInstanceHistorySyncSource,
  type ProviderHistorySyncAdapter,
  ProviderHistorySyncError,
  type ProviderHistorySyncFacet,
} from "@t3tools/provider-core/server/ProviderHistorySync";
import * as Effect from "effect/Effect";

import { makeOpenCodeHistorySync } from "../server/history.ts";
import type { OpenCodeRuntime, OpenCodeRuntimeError } from "../server/OpenCodeRuntime.ts";
import { makeOpenCode2HistorySyncAdapter } from "../server/v2/history.ts";
import type { OpenCode2Server } from "../server/v2/OpenCode2Server.ts";
import type { ProbedOpenCode } from "../server/versionProbe.ts";

/** Reads native history through the protocol of the generation that is installed. */
export function makeBetterT3HistorySync(input: {
  readonly driverKind: ProviderDriverKind;
  readonly instanceId: ProviderInstanceId;
  readonly continuationKey: string;
  readonly displayName: string;
  readonly generation: Effect.Effect<ProbedOpenCode, OpenCodeRuntimeError>;
  readonly runtime: OpenCodeRuntime["Service"];
  readonly server: OpenCode2Server["Service"];
  readonly settings: OpenCodeSettings;
  readonly environment: NodeJS.ProcessEnv;
  readonly defaultCwd: string;
}): ProviderHistorySyncFacet {
  const source = makeInstanceHistorySyncSource({
    driverKind: input.driverKind,
    instanceId: input.instanceId,
    continuationKey: input.continuationKey,
    displayName: input.displayName,
    capabilities: { search: true, archived: false, resume: true, activity: true },
  });
  const v1 = makeOpenCodeHistorySync({
    source,
    runtime: input.runtime,
    settings: input.settings,
    environment: input.environment,
    defaultCwd: input.defaultCwd,
  });
  const v2 = makeOpenCode2HistorySyncAdapter({ source, server: input.server });
  if (v1.availability !== "supported") return v1;

  const route = <A>(
    operation: string,
    sessionId: string | undefined,
    use: (adapter: ProviderHistorySyncAdapter) => Effect.Effect<A, ProviderHistorySyncError>,
  ) =>
    input.generation.pipe(
      Effect.mapError(
        (cause) =>
          new ProviderHistorySyncError({
            sourceId: source.sourceId,
            operation,
            ...(sessionId === undefined ? {} : { sessionId }),
            detail: "Failed to determine the OpenCode history protocol.",
            cause,
          }),
      ),
      Effect.flatMap((runtime) => use(runtime.generation === "v2" ? v2 : v1.adapter)),
    );
  return {
    ...v1,
    adapter: {
      list: (request) => route("list", undefined, (adapter) => adapter.list(request)),
      read: (request) => route("read", request.sessionId, (adapter) => adapter.read(request)),
      resumeCursor: (request) =>
        route("resume", request.sessionId, (adapter) => adapter.resumeCursor(request)),
      checkActivity: (request) =>
        route(
          "status",
          request.sessionId,
          (adapter) => adapter.checkActivity?.(request) ?? Effect.succeed("unknown"),
        ),
    },
  };
}
