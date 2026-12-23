import * as Layer from "effect/Layer";

import type * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import type * as ServerBrowser from "../preview/ServerBrowser.ts";
import { layerThreadReadsWithoutDeepPlan } from "./deepPlanReads.ts";
import { layerPreviewDocumentAccess } from "./previewDocumentAccess.ts";
import { layerAgentWsRpc } from "./wsAgents.ts";
import { layerToolWsRpc } from "./wsTools.ts";
import { layerWorkspaceWsRpc } from "./wsWorkspace.ts";

/** Adds the fork's RPC handlers to upstream's and puts the fork's rules in front of upstream's own. */
export const withBetterT3WsRpc =
  (options: {
    readonly currentSession: EnvironmentAuth.AuthenticatedSession;
    readonly serverBrowser: ServerBrowser.ServerBrowser["Service"];
    readonly acceptsDeepPlan: boolean;
  }) =>
  <Handlers, E, R>(upstream: Layer.Layer<Handlers, E, R>) => {
    const guarded = layerPreviewDocumentAccess(options).pipe(Layer.provideMerge(upstream));
    return Layer.mergeAll(
      options.acceptsDeepPlan
        ? guarded
        : layerThreadReadsWithoutDeepPlan.pipe(Layer.provideMerge(guarded)),
      layerAgentWsRpc(options),
      layerToolWsRpc,
      layerWorkspaceWsRpc(options),
    );
  };
