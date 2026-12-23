import {
  DEEP_PLAN_VERSION_QUERY_PARAM,
  DEEP_PLAN_VERSION_TEXT,
  ORCHESTRATION_V2_WS_METHODS,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import {
  withoutDeepPlanFromProjection,
  withoutDeepPlanFromShellRows,
  withoutDeepPlanFromShellStream,
  withoutDeepPlanFromThreadStream,
} from "../orchestration-v2/WireProjection.ts";
import { layerWrappedHandlers, pickWsRpcGroup } from "./wsRpcGroup.ts";

export const readsDeepPlan = (url: URL) =>
  url.searchParams.get(DEEP_PLAN_VERSION_QUERY_PARAM) === DEEP_PLAN_VERSION_TEXT;

const ThreadReadWsRpcGroup = pickWsRpcGroup([
  ORCHESTRATION_V2_WS_METHODS.searchThreads,
  ORCHESTRATION_V2_WS_METHODS.getArchivedShellSnapshot,
  ORCHESTRATION_V2_WS_METHODS.getThreadFamily,
  ORCHESTRATION_V2_WS_METHODS.getOlderSettledThreads,
  ORCHESTRATION_V2_WS_METHODS.getThreadProjection,
  ORCHESTRATION_V2_WS_METHODS.launchThread,
  ORCHESTRATION_V2_WS_METHODS.subscribeShell,
  ORCHESTRATION_V2_WS_METHODS.subscribeThread,
]);

/** Clients from before Deep Plan cannot decode its fields, so the threads they read go out without them. */
export const layerThreadReadsWithoutDeepPlan = layerWrappedHandlers(
  ThreadReadWsRpcGroup,
  Effect.succeed({
    [ORCHESTRATION_V2_WS_METHODS.searchThreads]: (input, next) =>
      next(input).pipe(Effect.map(withoutDeepPlanFromShellRows)),
    [ORCHESTRATION_V2_WS_METHODS.getArchivedShellSnapshot]: (input, next) =>
      next(input).pipe(Effect.map(withoutDeepPlanFromShellRows)),
    [ORCHESTRATION_V2_WS_METHODS.getThreadFamily]: (input, next) =>
      next(input).pipe(Effect.map(withoutDeepPlanFromShellRows)),
    [ORCHESTRATION_V2_WS_METHODS.getOlderSettledThreads]: (input, next) =>
      next(input).pipe(Effect.map(withoutDeepPlanFromShellRows)),
    [ORCHESTRATION_V2_WS_METHODS.getThreadProjection]: (input, next) =>
      next(input).pipe(Effect.map(withoutDeepPlanFromProjection)),
    [ORCHESTRATION_V2_WS_METHODS.launchThread]: (input, next) =>
      next(input).pipe(
        Effect.map((launched) => ({
          ...launched,
          projection: withoutDeepPlanFromProjection(launched.projection),
        })),
      ),
    [ORCHESTRATION_V2_WS_METHODS.subscribeShell]: (input, next) =>
      next(input).pipe(Stream.map(withoutDeepPlanFromShellStream)),
    [ORCHESTRATION_V2_WS_METHODS.subscribeThread]: (input, next) =>
      next(input).pipe(Stream.map(withoutDeepPlanFromThreadStream)),
  }),
);
