import {
  type DesktopPreviewAnnotationVoiceEvent,
  type PreviewAnnotationSubmissionResult,
  type PreviewAutomationRequest,
  type PreviewEvent,
  PreviewPickElementError,
  type PreviewPickElementInput,
  type PreviewPickElementResult,
  type PreviewSessionSnapshot,
  ThreadId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { constVoid } from "effect/Function";
import * as Schema from "effect/Schema";
import type { CDPSession, Page } from "playwright-core";

import type { PreviewManager } from "../preview/Manager.ts";
import type { ServerBrowser, ServerBrowserTabNotFoundError } from "../preview/ServerBrowser.ts";
import { ServerBrowserOperationError } from "../preview/ServerBrowserPage.ts";
import { BrowserControlInterrupted, type SessionControl } from "../preview/SessionControl.ts";
import * as PageAnnotation from "./pageAnnotation.ts";
import * as PreviewSecretFill from "./previewSecretFill.ts";
import * as SecretFill from "./secretFill.ts";

const isOperationError = Schema.is(ServerBrowserOperationError);

export type AnnotationOutput =
  | {
      readonly _tag: "annotation";
      readonly id: string;
      readonly result: PreviewAnnotationSubmissionResult | null;
    }
  | {
      readonly _tag: "annotationVoice";
      readonly id: string;
      readonly event: DesktopPreviewAnnotationVoiceEvent;
    };

export interface PickElementMember {
  readonly pickElementAt: (
    input: PreviewPickElementInput,
  ) => Effect.Effect<PreviewPickElementResult, PreviewPickElementError>;
}

interface TabRef {
  readonly threadId: string;
  readonly tabId: string;
}

interface BrowserViewer {
  readonly id: string;
  readonly paused: boolean;
  readonly push: (output: AnnotationOutput) => void;
}

interface BrowserTab {
  readonly threadId: ThreadId;
  readonly tabId: string;
  readonly page: Page;
  readonly cdp: CDPSession;
  readonly control: SessionControl;
  readonly viewers: ReadonlySet<BrowserViewer>;
  readonly loading: boolean;
  readonly dialog: unknown;
  usedAt: number;
}

interface Annotation {
  readonly id: string;
  readonly overlay: Awaited<ReturnType<typeof PageAnnotation.beginAnnotation>>;
}

const sameDocument = (source: string, target: string) => {
  const url = URL.parse(target);
  const opened = URL.parse(source);
  return !!opened && !!url && opened.origin === url.origin && opened.pathname === url.pathname;
};

/** The session that attaches a viewer. Agents look tabs up without one and find no document. */
const DocumentOwner = Context.Reference<string | undefined>(
  "t3/betterT3/serverBrowser/DocumentOwner",
  {
    defaultValue: () => undefined,
  },
);

export type BetterT3Browser<Tab extends BrowserTab> = ReturnType<typeof make<Tab>>;

export const make = <Tab extends BrowserTab>(options: {
  readonly manager: PreviewManager["Service"];
  readonly tabs: ReadonlyMap<string, Tab>;
  readonly navigate: (tab: Tab, url: string) => Promise<unknown>;
  readonly requireTab: (request: PreviewAutomationRequest) => Promise<Tab>;
  readonly recordAction: (tab: Tab, action: string, run: () => Promise<void>) => Promise<void>;
  readonly notFound: (tab: TabRef) => ServerBrowserTabNotFoundError;
}) => {
  const { manager, tabs } = options;
  const documentUrls = new WeakMap<BrowserTab, string>();
  const annotations = new WeakMap<BrowserViewer, Annotation>();

  const isDocument = (tab: BrowserTab) => documentUrls.has(tab);
  const publicTabs = () => [...tabs.values()].filter((tab) => !isDocument(tab));

  const list = Effect.fnUntraced(function* (threadId: string) {
    const documentOwner = yield* DocumentOwner;
    return yield* manager.list(
      { threadId: ThreadId.make(threadId) },
      documentOwner === undefined ? {} : { documentOwner },
    );
  });
  const listAll = (threadId: ThreadId) => manager.list({ threadId }, { includeAllDocuments: true });
  const closeSession = (tab: BrowserTab) =>
    manager.close({ threadId: tab.threadId, tabId: tab.tabId }, { includeAllDocuments: true });

  const finishAnnotation = (
    viewer: BrowserViewer,
    result: PreviewAnnotationSubmissionResult | null = null,
  ) => {
    const pick = annotations.get(viewer);
    if (!pick) return;
    annotations.delete(viewer);
    void pick.overlay.close();
    viewer.push({ _tag: "annotation", id: pick.id, result });
  };

  const finishUncontrolled = (tab: BrowserTab) => {
    for (const viewer of tab.viewers)
      if (viewer.id !== tab.control.controller) finishAnnotation(viewer);
  };

  const refuseAnnotation = (viewer: BrowserViewer, message: Record<string, unknown>) => {
    if (message.type === "annotation" && typeof message.id === "string")
      viewer.push({ _tag: "annotation", id: message.id, result: null });
  };

  /** Prepares the page of a document tab and answers whether the tab shows a document. */
  const openDocument = async (tab: Tab, snapshot: PreviewSessionSnapshot) => {
    if (!snapshot.document) return false;
    const { cdp } = tab;
    documentUrls.set(
      tab,
      snapshot.navStatus._tag === "Idle" ? "about:blank" : snapshot.navStatus.url,
    );
    // Only a workspace grant can change the document behind an annotation. Leave
    // subresources and subframes alone, including relative CSS, scripts and images.
    const { frameTree } = await cdp.send("Page.getFrameTree");
    cdp.on("Fetch.requestPaused", ({ request, requestId, frameId }) => {
      const denied =
        frameId === frameTree.frame.id && (request.method !== "GET" || !mayLoad(tab, request.url));
      void (
        denied
          ? cdp.send("Fetch.failRequest", { requestId, errorReason: "Aborted" })
          : cdp.send("Fetch.continueRequest", { requestId })
      ).catch(constVoid);
    });
    await cdp.send("Fetch.enable", {
      patterns: [{ urlPattern: "*", resourceType: "Document", requestStage: "Request" }],
    });
    await PageAnnotation.installAnnotation(cdp);
    cdp.on("Page.frameNavigated", ({ frame }) => {
      if (!frame.parentId) for (const viewer of tab.viewers) finishAnnotation(viewer);
    });
    return true;
  };

  const mayLoad = (tab: BrowserTab, url: string) => {
    const documentUrl = documentUrls.get(tab);
    return documentUrl === undefined || sameDocument(documentUrl, url);
  };

  /** Follows the document to a new revision and keeps its scroll position. */
  const followNavigation = (tab: Tab, event: PreviewEvent) => {
    if (
      !isDocument(tab) ||
      event.type !== "navigated" ||
      !event.documentNavigation ||
      event.snapshot.navStatus._tag !== "Loading"
    )
      return false;
    const url = event.snapshot.navStatus.url;
    void tab.control
      .system(async () => {
        for (const viewer of tab.viewers) finishAnnotation(viewer);
        const metrics = await tab.cdp.send("Page.getLayoutMetrics").catch(() => null);
        documentUrls.set(tab, url);
        await options.navigate(tab, url);
        if (!metrics || tab.page.url() !== url) return;
        const { pageX, pageY } = metrics.cssVisualViewport;
        const { frameTree } = await tab.cdp.send("Page.getFrameTree");
        const { executionContextId } = await tab.cdp.send("Page.createIsolatedWorld", {
          frameId: frameTree.frame.id,
          worldName: "t3-document-scroll",
        });
        await tab.cdp.send("Runtime.evaluate", {
          contextId: executionContextId,
          expression: `scrollTo({left:${pageX},top:${pageY},behavior:"instant"})`,
        });
      })
      .catch(constVoid);
    return true;
  };

  const annotate = async (
    tab: BrowserTab,
    viewer: BrowserViewer,
    message: Record<string, unknown>,
  ) => {
    const id = message.id;
    if (typeof id !== "string" || id.length > 64) return;
    finishAnnotation(viewer);
    if (!isDocument(tab) || tab.loading || !mayLoad(tab, tab.page.url()) || viewer.paused) {
      viewer.push({ _tag: "annotation", id, result: null });
      return;
    }
    try {
      const overlay = await PageAnnotation.beginAnnotation(tab.cdp, message);
      const pick = { id, overlay };
      annotations.set(viewer, pick);
      const active = () =>
        annotations.get(viewer) === pick && tab.control.controller === viewer.id && !viewer.paused;
      if (!active()) return finishAnnotation(viewer);
      void overlay
        .read((event) => {
          if (active()) viewer.push({ _tag: "annotationVoice", id, event });
        })
        .catch(() => null)
        .then((result) => {
          if (annotations.get(viewer) === pick) finishAnnotation(viewer, active() ? result : null);
        });
    } catch {
      viewer.push({ _tag: "annotation", id, result: null });
    }
  };

  /** Takes the annotation messages. A document tab also takes the ones that would leave its document. */
  const takesInput = async (
    tab: BrowserTab,
    viewer: BrowserViewer,
    message: Record<string, unknown>,
  ) => {
    const current = annotations.get(viewer);
    const pick = current && message.id === current.id ? current : undefined;
    switch (message.type) {
      case "annotation":
        await annotate(tab, viewer, message);
        return true;
      case "annotationCancel":
        if (pick) finishAnnotation(viewer);
        return true;
      case "annotationEnabled":
        await pick?.overlay.enabled(message.enabled === true);
        return true;
      case "annotationVoice":
        await pick?.overlay.voice(message.state);
        return true;
      case "navigate":
      case "history":
        return isDocument(tab);
      default:
        return false;
    }
  };

  const fillSecret = Effect.fn("ServerBrowser.fillSecret")(function* (
    request: PreviewSecretFill.PreviewSecretFillRequest,
  ) {
    const { threadId, tabId, tabIdExplicit, agentSessionId, timeoutMs } = request;
    const deadlineMs = performance.now() + timeoutMs;
    const tab = yield* Effect.tryPromise({
      try: () =>
        // Checked like typing: only the tab's own agent may act on it.
        options.requireTab({
          requestId: "fill-secret",
          threadId,
          tabId,
          tabIdExplicit,
          agentSessionId,
          operation: "type",
          input: {},
          timeoutMs,
        }),
      catch: () => new PreviewSecretFill.PreviewSecretFillError({ reason: "tab_not_found" }),
    });
    const now = yield* Clock.currentTimeMillis;
    yield* Effect.tryPromise({
      try: () =>
        tab.control.agent(
          agentSessionId,
          async () => {
            if (tab.dialog) throw new BrowserControlInterrupted();
            tab.usedAt = now;
            await options.recordAction(tab, "fill-secret", () =>
              SecretFill.fillSecret(tab.page, {
                locator: request.locator,
                value: request.value,
                allowedHosts: request.allowedHosts,
                timeout: Math.max(1, deadlineMs - performance.now()),
              }),
            );
          },
          deadlineMs,
        ),
      catch: (cause) =>
        new PreviewSecretFill.PreviewSecretFillError({
          reason:
            isOperationError(cause) && cause.tag === "PreviewAutomationTargetNotEditableError"
              ? "target_rejected"
              : "failed",
        }),
    });
  });

  const pickElementAt: PickElementMember["pickElementAt"] = Effect.fn(
    "ServerBrowser.pickElementAt",
  )(function* (input) {
    const tab = publicTabs().find(
      (tab) => tab.threadId === input.threadId && tab.tabId === input.tabId,
    );
    if (!tab)
      return yield* new PreviewPickElementError({ ...input, cause: options.notFound(input) });
    return yield* Effect.tryPromise({
      try: () => tab.control.observe(() => PageAnnotation.pickElementAt(tab.page, input)),
      catch: (cause) => new PreviewPickElementError({ ...input, cause }),
    }).pipe(
      Effect.timeout("5 seconds"),
      Effect.catchTags({
        TimeoutError: (cause) => new PreviewPickElementError({ ...input, cause }),
      }),
    );
  });

  const canAccess = (input: TabRef & { readonly documentOwner?: string }) =>
    manager
      .assertDocumentAccess(
        { threadId: ThreadId.make(input.threadId), tabId: input.tabId },
        input.documentOwner,
      )
      .pipe(Effect.isSuccess);

  const guard = (
    service: Omit<ServerBrowser["Service"], keyof PickElementMember>,
  ): ServerBrowser["Service"] => ({
    ...service,
    pickElementAt,
    attachViewer: (input) =>
      service.attachViewer(input).pipe(Effect.provideService(DocumentOwner, input.documentOwner)),
    answerFileChooser: (input) =>
      canAccess(input).pipe(
        Effect.flatMap((ok) => (ok ? service.answerFileChooser(input) : Effect.succeed(false))),
      ),
    openDownload: (input) =>
      canAccess(input).pipe(
        Effect.flatMap((ok) => (ok ? service.openDownload(input) : Effect.succeedNone)),
      ),
  });

  return {
    isDocument,
    publicTabs,
    list,
    listAll,
    closeSession,
    openDocument,
    mayLoad,
    followNavigation,
    finishAnnotation,
    finishUncontrolled,
    refuseAnnotation,
    takesInput,
    fillSecret,
    guard,
  };
};
