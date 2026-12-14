import type { ActionEvent } from "@openuidev/react-lang";
import { AGENT_UI_OPEN_THREAD_ACTION, plainFenceMarkdown } from "@t3tools/shared/agentUiTools";

export function isWebUrl(value: unknown): value is string {
  return typeof value === "string" && /^https?:\/\//i.test(value);
}

/** Images load only from https and inline data, as on web. */
export function isSafeImageSource(src: string) {
  return /^https:\/\//i.test(src) || /^data:image\/(?:png|jpe?g|gif|webp|avif);/i.test(src);
}

const IMAGE = /!\[([^\]\n]*)\]\([^)\n]*\)/g;
const WEB_LINK = /\[([^\]\n]*)\]\([^)\n]*\)/g;

/** Markdown that loads and opens nothing: images and links keep their text, code blocks stay code. */
export function agentUiInertMarkdown(markdown: string) {
  return (
    plainFenceMarkdown(markdown)
      .replace(IMAGE, "$1")
      .replace(WEB_LINK, "$1")
      // What is left could still be an image by reference, or a tag the renderer plays as a video.
      .replace(/!\[/g, "!\\[")
      .replace(/<(?=\/?[a-z])/gi, "&lt;")
  );
}

const COLUMN_WIDTH = { min: 64, max: 240, perCharacter: 8, padding: 24 } as const;

function cellLength(value: unknown): number {
  if (value === null || value === undefined) return 0;
  if (typeof value !== "object") return String(value).length;
  const props = (value as { readonly props?: Record<string, unknown> }).props;
  const shown = props?.label ?? props?.text;
  // A button or badge has its own padding; anything else gets a medium column.
  return typeof shown === "string" ? shown.length + 5 : 22;
}

/** A width for each table column by its longest cell, so rows line up without measuring. */
export function agentUiColumnWidths(
  columns: ReadonlyArray<string>,
  rows: ReadonlyArray<ReadonlyArray<unknown>>,
): ReadonlyArray<number> {
  const count = Math.max(columns.length, ...rows.map((row) => row.length));
  return Array.from({ length: count }, (_, index) => {
    const longest = Math.max(
      cellLength(columns[index]),
      ...rows.map((row) => cellLength(row[index])),
    );
    const width = longest * COLUMN_WIDTH.perCharacter + COLUMN_WIDTH.padding;
    return Math.min(COLUMN_WIDTH.max, Math.max(COLUMN_WIDTH.min, width));
  });
}

function formValues(event: ActionEvent): Record<string, unknown> | null {
  const form = event.formName ? event.formState?.[event.formName] : undefined;
  if (!form || typeof form !== "object") return null;
  const values = Object.fromEntries(
    Object.entries(form).map(([name, field]) => [
      name,
      field && typeof field === "object" && "value" in field ? field.value : field,
    ]),
  );
  return Object.keys(values).length > 0 ? values : null;
}

/** The message `@ToAssistant` sends: its text, then any context and form values as JSON. */
export function agentUiContinueMessage(event: ActionEvent): string {
  const parts = [event.humanFriendlyMessage.trim()];
  const context = event.params.context;
  if (context !== undefined && context !== null && context !== "") {
    parts.push(typeof context === "string" ? context : JSON.stringify(context));
  }
  const values = formValues(event);
  if (values) parts.push(JSON.stringify(values));
  return parts.filter((part) => part.length > 0).join("\n\n");
}

/** Whether a Button's action talks to the agent; a button without an action plan does. */
export function agentUiActionContinues(action: unknown): boolean {
  const steps = (
    action as { readonly steps?: ReadonlyArray<{ readonly type: string }> } | undefined
  )?.steps;
  return steps === undefined || steps.some((step) => step.type === "continue_conversation");
}

/** Where an action event goes on this client; anything else is handled inside the renderer. */
export function agentUiActionTarget(event: {
  readonly type: string;
  readonly params: ActionEvent["params"];
}):
  | { readonly kind: "continue" }
  | { readonly kind: "open"; readonly url: string }
  | { readonly kind: "thread"; readonly threadId: string }
  | null {
  if (event.type === "continue_conversation") return { kind: "continue" };
  if (event.type === AGENT_UI_OPEN_THREAD_ACTION) {
    const threadId = String(event.params.threadId ?? "").trim();
    return threadId === "" ? null : { kind: "thread", threadId };
  }
  if (event.type === "open_url") {
    const url = String(event.params.url ?? "");
    return isWebUrl(url) ? { kind: "open", url } : null;
  }
  return null;
}

function boundedMap<V>(limit: number) {
  const entries = new Map<string, V>();
  return {
    get: (key: string) => entries.get(key),
    set: (key: string, value: V) => {
      entries.delete(key);
      entries.set(key, value);
      if (entries.size > limit) {
        const oldest = entries.keys().next().value;
        if (oldest !== undefined) entries.delete(oldest);
      }
    },
  };
}

/** Form and `$state` values of each block, so they survive the row remounting. Memory only. */
export function createAgentUiStateStore(limit = 200) {
  const states = boundedMap<Record<string, unknown>>(limit);
  return { read: states.get, write: states.set };
}

export const agentUiStateStore = createAgentUiStateStore();

/**
 * Which elements of a block have been shown, so each animates in once. Named statements are
 * remembered by name; an unnamed element mounting with its block's remount (list recycling,
 * Show UI) counts as already shown.
 */
export function createBuildUpRegistry(limit = 200) {
  const blocks = boundedMap<{ readonly seen: Set<string>; settling: boolean }>(limit);
  return {
    /** Called as a block mounts; returns whether it was shown before. */
    beginMount(blockKey: string): boolean {
      const known = blocks.get(blockKey);
      if (known) {
        known.settling = true;
        return true;
      }
      blocks.set(blockKey, { seen: new Set(), settling: false });
      return false;
    },
    /** Called once the block's first commit is on screen. */
    endMount(blockKey: string) {
      const block = blocks.get(blockKey);
      if (block) block.settling = false;
    },
    /** Whether an element mounting now animates in; marks it as shown either way. */
    claim(blockKey: string, statementId: string | undefined, live: boolean): boolean {
      const block = blocks.get(blockKey);
      if (!block) return false;
      if (statementId === undefined) return live && !block.settling;
      if (block.seen.has(statementId)) return false;
      block.seen.add(statementId);
      return live;
    },
  };
}

export const agentUiBuildUp = createBuildUpRegistry();

/** A chat block opened full screen: what the full-screen route needs, kept out of its params. */
export interface AgentUiExpandedBlock {
  readonly document: string;
  readonly title: string | null;
  readonly send: ((message: string) => Promise<unknown>) | undefined;
  readonly continueDisabledReason: string | null;
}

/** Blocks opened full screen, by block key; the route reads one back after a remount. */
export const agentUiExpandedBlocks = boundedMap<AgentUiExpandedBlock>(20);
