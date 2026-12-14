import { isPlainObject } from "./agentUiTools.ts";

/** A `messages` or `media` answer together with the query that other pages can be read with. */
export interface ArchivePage {
  readonly offset: number;
  readonly total: number;
  readonly items: ReadonlyArray<unknown>;
  readonly query: Readonly<Record<string, unknown>>;
}

export const archivePage = (value: unknown): ArchivePage | null =>
  isPlainObject(value) &&
  Array.isArray(value.items) &&
  typeof value.offset === "number" &&
  typeof value.total === "number" &&
  isPlainObject(value.query)
    ? (value as unknown as ArchivePage)
    : null;

export type ArchiveListSide = "before" | "after";
export interface ArchiveListState {
  readonly offset: number;
  readonly total: number;
  readonly items: ReadonlyArray<unknown>;
  readonly before: "idle" | "loading" | "failed";
  readonly after: "idle" | "loading" | "failed";
}

const DEFAULT_PAGE = 50;

/**
 * Everything read so far of one archive list. It starts with the page a document queried and grows
 * at both ends, so the document needs no paging of its own.
 */
export function createArchiveList(
  first: ArchivePage,
  read: (query: Record<string, unknown>) => Promise<unknown>,
) {
  const { around, ...filters } = first.query;
  // The page around a message ignores the filters, so the pages beside it must ignore them too.
  const query =
    around === undefined ? filters : { view: filters.view, snapshotId: filters.snapshotId };
  const size = typeof filters.limit === "number" ? Math.max(1, filters.limit) : DEFAULT_PAGE;
  const listeners = new Set<() => void>();
  let state: ArchiveListState = {
    offset: first.offset,
    total: first.total,
    items: first.items,
    before: "idle",
    after: "idle",
  };
  let place: string | null = null;
  const set = (next: Partial<ArchiveListState>) => {
    state = { ...state, ...next };
    for (const listener of listeners) listener();
  };

  const put = (page: ArchivePage) => {
    const start = page.offset - state.offset;
    const end = start + page.items.length;
    if (start > state.items.length || end < 0) return;
    const known = state.items.slice(Math.max(0, start), Math.max(0, end));
    if (page.total === state.total && JSON.stringify(known) === JSON.stringify(page.items)) return;
    set({
      offset: Math.min(state.offset, page.offset),
      total: page.total,
      items: [
        ...state.items.slice(0, Math.max(0, start)),
        ...page.items,
        ...state.items.slice(Math.max(0, end)),
      ],
    });
  };

  /** Pages keep the places the first one gives them, so a repeated read is the same query. */
  const readPage = async (position: number) => {
    const start = first.offset + Math.floor((position - first.offset) / size) * size;
    const offset = Math.max(0, start);
    const limit = Math.min(start + size, state.total) - offset;
    const page = archivePage(await read({ ...query, offset, limit }).catch(() => null));
    return page?.offset === offset && page.items.length > 0 ? page : null;
  };

  return {
    /** Key of what was in view last, to come back to after the document showed something else. */
    getPlace: () => place,
    keepPlace: (key: string | null) => {
      place = key;
    },
    getState: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /** Takes over the document's newest answer to the first page's query. */
    accept: put,
    load: async (side: ArchiveListSide) => {
      const position = side === "before" ? state.offset - 1 : state.offset + state.items.length;
      if (state[side] === "loading" || position < 0 || position >= state.total) return;
      set({ [side]: "loading" });
      const page = await readPage(position);
      if (page !== null) put(page);
      set({ [side]: page === null ? "failed" : "idle" });
    },
    /** Reads the pages with these rows again; the document keeps the first one current itself. */
    refresh: async (from: number, to: number) => {
      const pages = new Set(
        [from, to].map((index) => Math.floor((state.offset + index - first.offset) / size)),
      );
      pages.delete(0);
      for (const number of pages) {
        const page = await readPage(first.offset + number * size);
        if (page !== null) put(page);
      }
    },
  };
}

export type ArchiveList = ReturnType<typeof createArchiveList>;

const LISTS_KEPT = 8;

/** The lists of one open app. One stays as read while the app shows something else. */
export function createArchiveLists(read: Parameters<typeof createArchiveList>[1]) {
  const lists = new Map<string, ArchiveList>();
  return (page: ArchivePage): ArchiveList => {
    const key = JSON.stringify(page.query);
    const list = lists.get(key) ?? createArchiveList(page, read);
    lists.delete(key);
    lists.set(key, list);
    if (lists.size > LISTS_KEPT) lists.delete(lists.keys().next().value!);
    return list;
  };
}

export type ArchiveLists = ReturnType<typeof createArchiveLists>;
