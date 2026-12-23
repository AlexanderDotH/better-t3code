import { UsageCallKind, UsageContextDiagnostics } from "@t3tools/contracts";
import {
  type SelectedFields,
  tokenCount,
  type TranscriptUsageFormat,
} from "@t3tools/provider-core/server/usage";
import * as Schema from "effect/Schema";

import {
  ClaudeUsageContext,
  CodexUsageContext,
  initialClaudeUsageContext,
  observeClaudeUsageContext,
  observeCodexResponseContext,
  takeClaudeUsageContext,
} from "../../usage/usageContextAttribution.ts";

export {
  initialCodexUsageContext as initialBetterT3CodexContext,
  observeCodexSessionContext as observeBetterT3CodexSession,
  takeCodexUsageContext as takeBetterT3CodexContext,
} from "../../usage/usageContextAttribution.ts";

export const betterT3CodexContextFields = CodexUsageContext.fields;

const RequestContext = Schema.Struct({
  callKind: Schema.optionalKey(UsageCallKind),
  diagnostics: Schema.optionalKey(UsageContextDiagnostics),
});

export const betterT3RequestFields = RequestContext.fields;

/** Picks the fork's fields, because a request read earlier also holds its own token usage. */
export const betterT3RequestContext = ({
  callKind,
  diagnostics,
}: typeof RequestContext.Type): typeof RequestContext.Type => ({
  ...(callKind === undefined ? {} : { callKind }),
  ...(diagnostics === undefined ? {} : { diagnostics }),
});

export const BETTER_T3_CODEX_PAYLOAD_FIELDS = {
  base_instructions: true,
  role: true,
  content: { text: true },
  name: true,
  call_id: true,
  output: { text: true, content: true, output: true },
} satisfies SelectedFields;

export const BETTER_T3_CODEX_MARKERS = ['"response_item"', '"context_compacted"'] as const;

/** True for a line that only tells what the next request carries, not what it used. */
export function observeBetterT3CodexLine(
  record: Record<string, unknown>,
  payload: Record<string, unknown>,
  state: CodexUsageContext,
): boolean {
  if (record["type"] === "response_item") {
    observeCodexResponseContext(payload, state);
    return true;
  }
  if (record["type"] === "event_msg" && payload["type"] === "context_compacted") {
    state.pendingDiagnostics.compactionEvents += 1;
    return true;
  }
  return false;
}

export function noteBetterT3ContextWindow(state: CodexUsageContext, info: Record<string, unknown>) {
  const pending = state.pendingDiagnostics;
  pending.maxContextTokens = Math.max(
    pending.maxContextTokens,
    tokenCount(info["model_context_window"]),
  );
}

/** Reads what kind of call a Claude response answers from the user line before it. */
export function withBetterT3ClaudeContext(
  format: Omit<TranscriptUsageFormat<void>, "readMalformedRecords" | "state">,
): TranscriptUsageFormat<ClaudeUsageContext> {
  const parseProjected: TranscriptUsageFormat<ClaudeUsageContext>["parseProjected"] = (
    projected,
    state,
  ) => {
    if (typeof projected !== "object" || projected === null) return [];
    const line = projected as Record<string, unknown>;
    if (line["type"] === "user") {
      observeClaudeUsageContext(line, state);
      return [];
    }
    const [executor, ...advisors] = format.parseProjected(projected, undefined);
    if (executor === undefined) return [];
    const attribution = takeClaudeUsageContext(line, state);
    return [
      { ...executor, ...attribution },
      ...advisors.map((advisor) => ({ ...advisor, callKind: attribution.callKind })),
    ];
  };
  const { message } = format.selectFields;
  return {
    ...format,
    selectFields: {
      ...format.selectFields,
      isSidechain: true,
      message: { ...(typeof message === "object" ? message : {}), content: { text: true } },
    },
    usageMarkers: [...format.usageMarkers, '"user"'],
    parseLine: (line, state) => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(line);
      } catch {
        return [];
      }
      return parseProjected(parsed, state);
    },
    parseProjected,
    state: { initial: initialClaudeUsageContext, schema: ClaudeUsageContext },
  };
}
