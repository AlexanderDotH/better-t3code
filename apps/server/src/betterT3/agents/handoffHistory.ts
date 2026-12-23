import type {
  OrchestrationV2AppThread,
  OrchestrationV2TurnItem,
  ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import type { ProjectionStoreV2Shape } from "../../orchestration-v2/ProjectionStore.ts";

export type BetterT3ForkHistoryStore = Pick<
  ProjectionStoreV2Shape,
  "getThreadRecords" | "getForkSourceRunIds" | "getTimelinePage" | "freezeConversationItems"
>;

type Segment = ReadonlyArray<OrchestrationV2TurnItem>;

/** What `threadId` inherited; a fork at one message or plan already holds all history before it. */
export const betterT3InheritedHistory = (
  projectionStore: BetterT3ForkHistoryStore,
  threadId: ThreadId,
) => ({
  /** True when `thread` is such a fork. Its inherited rows are then the first segment. */
  endsAt: Effect.fnUntraced(function* (thread: OrchestrationV2AppThread, segments: Array<Segment>) {
    if (thread.lineage.sideChat === true || thread.forkHistoryItemCount === undefined) return false;
    const inherited: OrchestrationV2TurnItem[] = [];
    let afterPosition = -1;
    while (true) {
      const page = yield* projectionStore.getTimelinePage(thread.id, {
        afterPosition,
        limit: 128,
        view: "activity",
      });
      for (const row of page.items) if (row.visibility === "inherited") inherited.push(row.item);
      if (
        !page.hasMore ||
        page.items.some((row) => row.visibility === "local") ||
        page.items.length === 0
      )
        break;
      afterPosition = page.items.at(-1)!.position;
    }
    segments.unshift(inherited);
    return true;
  }),
  freeze: (segments: ReadonlyArray<Segment>) => {
    const items = segments.flat();
    return items.length === 0
      ? Effect.succeed(items)
      : projectionStore.freezeConversationItems(threadId, items);
  },
});
