import type { ModelSelection, ServerProviderModel, TurnTokenUsage } from "@t3tools/contracts";
import { isCodexCompactionConflictMessage } from "@t3tools/shared/codexContext";
import * as Effect from "effect/Effect";

import { resolveAttachmentPath } from "../../attachmentStore.ts";
import {
  type CodexTurnTokenUsageState,
  completeCodexTurnTokenUsage,
} from "../../provider/CodexTurnTokenUsage.ts";
import type { BetterT3TurnInput } from "./adapterTypes.ts";

export function isCodexCompactionConflict(error: {
  readonly message: string;
  readonly codexErrorInfo?: unknown;
}): boolean {
  const info = error.codexErrorInfo;
  const blocked =
    typeof info === "object" && info !== null ? Reflect.get(info, "activeTurnNotSteerable") : null;
  return (
    (typeof blocked === "object" &&
      blocked !== null &&
      Reflect.get(blocked, "turnKind") === "compact") ||
    isCodexCompactionConflictMessage(error.message)
  );
}

const CODEX_CONTEXT_FULL_PATTERN =
  /context[_ ](?:window|length)(?:[_ ](?:limit|is))?[_ ](?:exceeded|full)|exceeds? (?:the |your |this model's )?(?:maximum )?context (?:window|length)/i;

export function isCodexContextFull(message: string, code: string | null | undefined): boolean {
  return code === "contextWindowExceeded" || CODEX_CONTEXT_FULL_PATTERN.test(message);
}

/** The running turn's usage so far, for budgets and live counters. */
export function betterT3RunningUsage(
  state: CodexTurnTokenUsageState,
  turnId: string,
): { readonly turnTokenUsage?: TurnTokenUsage } {
  const usage = state.byTurnId.get(turnId);
  if (!usage?.observed) return {};
  // Completing ends the turn in the state it gets, so it gets a copy.
  const snapshot = { ...state, byTurnId: new Map([[turnId, usage]]) };
  return { turnTokenUsage: completeCodexTurnTokenUsage(snapshot, turnId, false) };
}

interface CodexTokenCounts {
  readonly totalTokens: number;
  readonly inputTokens: number;
  readonly cachedInputTokens: number;
  readonly outputTokens: number;
  readonly reasoningOutputTokens: number;
}

export const betterT3SubagentUsage = (total: CodexTokenCounts) => ({
  totalTokens: Math.max(0, total.totalTokens),
  inputTokens: Math.max(0, total.inputTokens),
  cachedInputTokens: Math.max(0, total.cachedInputTokens),
  outputTokens: Math.max(0, total.outputTokens),
  reasoningOutputTokens: Math.max(0, total.reasoningOutputTokens),
});

/** A steer keeps the running turn's model unless it names its own. */
export const betterT3SteerInput = <Steer extends { readonly modelSelection?: ModelSelection }>(
  steer: Steer,
  active: { readonly modelSelection: ModelSelection },
) => ({ ...steer, modelSelection: steer.modelSelection ?? active.modelSelection });

const isCodexAudioMimeType = (mimeType: string) =>
  /^audio\/(?:wav|x-wav|wave|mpeg|mp3)(?:;|$)/i.test(mimeType);

/** A model that cannot hear drops the audio without an error, so it only gets the file's path. */
export const betterT3CodexAudioItems = Effect.fn("betterT3CodexAudioItems")(function* (
  models: Effect.Effect<ReadonlyArray<ServerProviderModel>> | undefined,
  attachmentsDir: string,
  turn: {
    readonly message: BetterT3TurnInput["message"];
    readonly modelSelection?: ModelSelection;
  },
) {
  const paths = turn.message.attachments.flatMap((attachment) => {
    if (attachment.type !== "file" || !isCodexAudioMimeType(attachment.mimeType)) return [];
    const path = resolveAttachmentPath({ attachmentsDir, attachment });
    return path === null ? [] : [path];
  });
  if (paths.length === 0 || models === undefined) return [];
  const hears = (yield* models)
    .find((model) => model.slug === turn.modelSelection?.model)
    ?.capabilities?.inputModalities?.includes("audio");
  return hears ? paths.map((path) => ({ type: "localAudio" as const, path })) : [];
});
