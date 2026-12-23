import { PreviewInvalidUrlError, WS_METHODS } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SecureRandom from "effect/crypto/SecureRandom";

import { ASSET_ROUTE_PREFIX, decodeRelativePath, verifyAssetToken } from "../assets/AssetAccess.ts";
import * as AssetSigner from "../assets/AssetSigner.ts";
import type * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as PreviewManager from "../preview/Manager.ts";
import { layerWrappedHandlers, pickWsRpcGroup } from "./wsRpcGroup.ts";

export const isHtmlDocumentAssetUrl = Effect.fn("PreviewDocumentAccess.isHtmlDocumentAssetUrl")(
  function* (address: string | undefined) {
    if (address === undefined || !URL.canParse(address)) return false;
    const url = new URL(address);
    const prefix = `${ASSET_ROUTE_PREFIX}/`;
    if (
      (url.protocol !== "http:" && url.protocol !== "https:") ||
      url.username ||
      url.password ||
      !url.pathname.startsWith(prefix)
    )
      return false;
    const [token, encodedName, remainder] = url.pathname.slice(prefix.length).split("/");
    if (!token || !encodedName || remainder !== undefined) return false;
    const name = decodeRelativePath(encodedName);
    if (!name || /[/\\]/.test(name)) return false;
    const verified = yield* verifyAssetToken(token);
    const claims = verified?.claims;
    if (claims?.kind === "workspace-file") {
      return claims.entryFileName === name && /\.html?$/i.test(name);
    }
    return (
      claims?.kind === "attachment" &&
      !claims.download &&
      claims.mimeType === "text/html" &&
      claims.renderIntent === undefined &&
      (claims.fileName === undefined || claims.fileName === name)
    );
  },
);

export const authorizePreviewDocumentUrl = Effect.fnUntraced(function* (input: {
  readonly url?: string | undefined;
}) {
  if (!(yield* isHtmlDocumentAssetUrl(input.url))) {
    return yield* new PreviewInvalidUrlError({
      inputLength: input.url?.length ?? 0,
      reason: "unexpected",
      cause: "A document preview requires an inline HTML asset.",
    });
  }
});

const PreviewTabWsRpcGroup = pickWsRpcGroup([
  WS_METHODS.previewOpen,
  WS_METHODS.previewResize,
  WS_METHODS.previewAdjust,
  WS_METHODS.previewClose,
  WS_METHODS.previewList,
  WS_METHODS.previewReportStatus,
  WS_METHODS.subscribePreviewEvents,
]);

/** A document tab shows a file to the session that opened it, so every other session is kept out. */
export const layerPreviewDocumentAccess = (options: {
  readonly currentSession: EnvironmentAuth.AuthenticatedSession;
}) =>
  layerWrappedHandlers(
    PreviewTabWsRpcGroup,
    Effect.gen(function* () {
      const currentSessionId = options.currentSession.sessionId;
      const previewManager = yield* PreviewManager.PreviewManager;
      const assetSigner = yield* AssetSigner.AssetSigner;
      const random = yield* SecureRandom.SecureRandom;
      const previewConnectionId = yield* random.uuidV4();
      yield* Effect.addFinalizer(() => previewManager.closeDocumentConnection(previewConnectionId));
      const previewOwner = { documentOwner: currentSessionId };
      return {
        [WS_METHODS.previewOpen]: (input, next) =>
          input.document
            ? authorizePreviewDocumentUrl(input).pipe(
                Effect.provideService(AssetSigner.AssetSigner, assetSigner),
                Effect.andThen(
                  previewManager.open({
                    ...input,
                    documentOwner: currentSessionId,
                    documentConnectionId: previewConnectionId,
                  }),
                ),
              )
            : next(input),
        [WS_METHODS.previewResize]: (input, next) =>
          previewManager
            .assertDocumentAccess(input, currentSessionId)
            .pipe(Effect.andThen(next(input))),
        [WS_METHODS.previewAdjust]: (input, next) =>
          previewManager
            .assertDocumentAccess(input, currentSessionId)
            .pipe(Effect.andThen(next(input))),
        [WS_METHODS.previewClose]: (input, next) =>
          input.tabId === undefined
            ? next(input)
            : previewManager
                .assertDocumentAccess(
                  { threadId: input.threadId, tabId: input.tabId },
                  currentSessionId,
                )
                .pipe(Effect.andThen(previewManager.close(input, previewOwner))),
        [WS_METHODS.previewList]: (input) => previewManager.list(input, previewOwner),
        [WS_METHODS.previewReportStatus]: (input, next) =>
          previewManager
            .assertDocumentAccess(input, currentSessionId)
            .pipe(Effect.andThen(next(input))),
        [WS_METHODS.subscribePreviewEvents]: () => previewManager.eventsForOwner(currentSessionId),
      };
    }),
  );
