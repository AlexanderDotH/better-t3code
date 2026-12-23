import {
  INCOGNITO_BROWSER_PROFILE_ID,
  type PreviewCloseInput,
  PreviewControlRequiredError,
  type PreviewError,
  type PreviewEvent,
  type PreviewInvalidUrlError,
  type PreviewListInput,
  type PreviewListResult,
  type PreviewNavigateInput,
  type PreviewRefreshInput,
  PreviewSessionLookupError,
  type PreviewSessionSnapshot,
  type ThreadId,
} from "@t3tools/contracts";
import { newPreviewTabId } from "@t3tools/shared/preview";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as PubSub from "effect/PubSub";
import * as Stream from "effect/Stream";

import type { PreviewManager } from "../preview/Manager.ts";

interface PreviewDocumentVisibility {
  readonly documentOwner?: string;
  readonly includeAllDocuments?: boolean;
}

export interface PreviewDocumentMembers {
  readonly navigate: (
    input: PreviewNavigateInput,
  ) => Effect.Effect<PreviewSessionSnapshot, PreviewError>;
  readonly refresh: (input: PreviewRefreshInput) => Effect.Effect<void, PreviewError>;
  readonly close: (
    input: PreviewCloseInput,
    visibility?: PreviewDocumentVisibility,
  ) => Effect.Effect<void, PreviewError>;
  readonly closeDocumentConnection: (connectionId: string) => Effect.Effect<void>;
  readonly list: (
    input: PreviewListInput,
    visibility?: PreviewDocumentVisibility,
  ) => Effect.Effect<PreviewListResult>;
  readonly eventsForOwner: (documentOwner: string) => Stream.Stream<PreviewEvent>;
  readonly assertDocumentAccess: (
    input: PreviewCloseInput,
    documentOwner?: string,
  ) => Effect.Effect<boolean, PreviewSessionLookupError>;
}

interface TabRef {
  readonly threadId: string;
  readonly tabId: string;
}

interface DocumentTab {
  readonly threadId: ThreadId;
  readonly tabId: string;
  readonly owner: string;
  readonly connectionId: string | undefined;
}

interface PreviewSession extends TabRef {
  readonly snapshot: PreviewSessionSnapshot;
}

type NavigatedEvent = Extract<PreviewEvent, { readonly type: "navigated" }>;

type MutateExistingSession = <R, E>(
  threadId: string,
  tabId: string,
  mutator: (session: PreviewSession) => Effect.Effect<
    {
      next: PreviewSession;
      emit: Omit<NavigatedEvent, "revision" | "serverEpoch"> | null;
      result: R;
    },
    E
  >,
) => Effect.Effect<R, E | PreviewSessionLookupError>;

const tabKey = (tab: TabRef) => `${tab.threadId}\u0000${tab.tabId}`;

/** Keeps a document tab and its events to the session that opened it. */
export const make = (eventsPubSub: PubSub.PubSub<PreviewEvent>) => {
  const documents = new Map<string, DocumentTab>();
  const allEvents = Stream.fromPubSub(eventsPubSub);
  // Keep the owner off the wire, including for failure and close events without a snapshot.
  const eventOwners = new WeakMap<PreviewEvent, string>();

  const publish = (event: PreviewEvent) => {
    const document = documents.get(tabKey(event));
    if (document) eventOwners.set(event, document.owner);
    return PubSub.publish(eventsPubSub, event);
  };

  const isVisible = (tab: TabRef, visibility?: PreviewDocumentVisibility) => {
    const document = documents.get(tabKey(tab));
    return (
      document === undefined ||
      visibility?.includeAllDocuments === true ||
      document.owner === visibility?.documentOwner
    );
  };

  const guard = (
    mutateExistingSession: MutateExistingSession,
    normalizeUrl: (rawUrl: string) => Effect.Effect<string, PreviewInvalidUrlError>,
    manager: Omit<
      PreviewManager["Service"],
      Exclude<keyof PreviewDocumentMembers, "close" | "list">
    >,
  ): PreviewManager["Service"] => {
    const open: PreviewManager["Service"]["open"] = Effect.fnUntraced(function* (input) {
      const { documentOwner: owner, documentConnectionId: connectionId } = input;
      if (!input.document) return yield* manager.open(input);
      if (owner === undefined) {
        return yield* new PreviewSessionLookupError({
          threadId: input.threadId,
          tabId: newPreviewTabId(),
        });
      }
      return yield* manager.open({
        ...input,
        profileId: INCOGNITO_BROWSER_PROFILE_ID,
        beforePublish: (snapshot) => {
          documents.set(tabKey(snapshot), {
            threadId: input.threadId,
            tabId: snapshot.tabId,
            owner,
            connectionId,
          });
          input.beforePublish?.(snapshot);
        },
      });
    });

    const navigate = Effect.fn("PreviewManager.navigate")(function* (input: PreviewNavigateInput) {
      const url = yield* normalizeUrl(input.url);
      return yield* mutateExistingSession(
        input.threadId,
        input.tabId,
        Effect.fn("PreviewManager.navigateSession")(function* (session) {
          const document = session.snapshot.document === true;
          if (session.snapshot.runtime === "server" && !document)
            return yield* new PreviewControlRequiredError({ tabId: input.tabId });
          const snapshot: PreviewSessionSnapshot = {
            ...session.snapshot,
            navStatus: {
              _tag: document ? "Loading" : "Success",
              url,
              title:
                input.resolvedTitle ??
                (session.snapshot.navStatus._tag === "Idle"
                  ? ""
                  : session.snapshot.navStatus.title),
            },
            updatedAt: DateTime.formatIso(yield* DateTime.now),
          };
          return {
            next: { ...session, snapshot },
            emit: {
              type: "navigated",
              threadId: session.threadId,
              tabId: session.tabId,
              createdAt: snapshot.updatedAt,
              snapshot,
              ...(document ? { documentNavigation: true as const } : {}),
            },
            result: snapshot,
          };
        }),
      );
    });

    // Legacy desktop clients perform the reload before reporting this request.
    const refresh = Effect.fn("PreviewManager.refresh")(function* (input: PreviewRefreshInput) {
      yield* mutateExistingSession(input.threadId, input.tabId, (session) =>
        Effect.succeed({ next: session, emit: null, result: undefined }),
      );
    });

    const closeTab = (threadId: ThreadId, tabId: string) =>
      manager
        .close({ threadId, tabId })
        .pipe(Effect.andThen(Effect.sync(() => documents.delete(tabKey({ threadId, tabId })))));

    const close: PreviewDocumentMembers["close"] = Effect.fnUntraced(function* (input, visibility) {
      const { threadId, tabId } = input;
      if (tabId !== undefined) {
        if (isVisible({ threadId, tabId }, visibility)) yield* closeTab(threadId, tabId);
        return;
      }
      if (![...documents.values()].some((document) => document.threadId === threadId)) {
        return yield* manager.close(input);
      }
      const { sessions } = yield* manager.list({ threadId });
      yield* Effect.forEach(
        sessions.filter((session) => isVisible(session, visibility)),
        (session) => closeTab(threadId, session.tabId),
        { concurrency: "unbounded", discard: true },
      );
    });

    const closeDocumentConnection = (connectionId: string) =>
      Effect.suspend(() =>
        Effect.forEach(
          [...documents.values()].filter((document) => document.connectionId === connectionId),
          (document) => closeTab(document.threadId, document.tabId),
          { concurrency: "unbounded", discard: true },
        ),
      ).pipe(Effect.orDie);

    const list: PreviewDocumentMembers["list"] = (input, visibility) =>
      manager.list(input).pipe(
        Effect.map((result) => ({
          ...result,
          sessions: result.sessions.filter((session) => isVisible(session, visibility)),
        })),
      );

    const assertDocumentAccess = Effect.fn("PreviewManager.assertDocumentAccess")(function* (
      { threadId, tabId }: PreviewCloseInput,
      documentOwner?: string,
    ) {
      if (tabId === undefined) return false;
      const document = documents.get(tabKey({ threadId, tabId }));
      if (document && document.owner !== documentOwner) {
        return yield* new PreviewSessionLookupError({ threadId, tabId });
      }
      return document !== undefined;
    });

    return {
      ...manager,
      open,
      navigate,
      refresh,
      close,
      closeDocumentConnection,
      list,
      events: manager.events.pipe(Stream.filter((event) => !eventOwners.has(event))),
      eventsForOwner: (documentOwner) =>
        allEvents.pipe(
          Stream.filter((event) => {
            const owner = eventOwners.get(event);
            return owner === undefined || owner === documentOwner;
          }),
        ),
      assertDocumentAccess,
    };
  };

  return { publish, guard };
};
