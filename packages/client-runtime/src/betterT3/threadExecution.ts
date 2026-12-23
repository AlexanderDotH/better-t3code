import type { ModelSelection, ProviderInstanceId } from "@t3tools/contracts";
import { isAutoReasoningEnabled } from "@t3tools/shared/model";
import { getProviderClient } from "../providerClients.ts";
import type { ThreadStructure } from "../state/models.ts";
import type { BetterT3ThreadRunFields } from "./threadModels.ts";

type Run = ThreadStructure["runs"][number];

export function betterT3ThreadRunFields(run: Run): BetterT3ThreadRunFields {
  return {
    ...(run.resolvedModelSelection === undefined
      ? {}
      : { resolvedModelSelection: run.resolvedModelSelection }),
    ...(run.autoReasoning === undefined ? {} : { autoReasoning: run.autoReasoning }),
  };
}

/** The selection auto reasoning resolved for the shown run. Undefined when the thread does not use it. */
export function betterT3AutoReasoningSelection(
  selected: ModelSelection,
  run: Run | null,
): ModelSelection | null | undefined {
  if (
    run !== null &&
    isAutoReasoningEnabled(selected) &&
    isAutoReasoningEnabled(run.modelSelection) &&
    run.modelSelection.instanceId === selected.instanceId &&
    run.modelSelection.model === selected.model
  ) {
    return run.resolvedModelSelection ?? null;
  }
  return undefined;
}

export interface RoutedModel {
  readonly instanceId: ProviderInstanceId;
  /** The selected router model. */
  readonly model: string;
  readonly routedModel: string;
}

/**
 * The model a router, such as Fireworks' Nexus Auto, last answered with in this thread.
 * Null for other models and before the first answer.
 */
export function deriveRoutedModel(
  projection: Pick<ThreadStructure, "thread" | "providerThreads" | "providerTurns">,
): RoutedModel | null {
  const selected = projection.thread.modelSelection;
  const providerThread = projection.providerThreads.find(
    (candidate) =>
      candidate.id === projection.thread.activeProviderThreadId &&
      candidate.providerInstanceId === selected.instanceId,
  );
  if (!providerThread) return null;
  if (!getProviderClient(providerThread.driver)?.routerModels?.includes(selected.model))
    return null;
  const routedModel = projection.providerTurns.findLast(
    (turn) => turn.providerThreadId === providerThread.id && turn.model !== undefined,
  )?.model;
  return routedModel === undefined || routedModel === selected.model
    ? null
    : { instanceId: selected.instanceId, model: selected.model, routedModel };
}
