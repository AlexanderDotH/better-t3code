import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { assetFileResponse, downloadContentDisposition } from "../http.ts";
import { requestUrl } from "../requestUrl.ts";
import { AGENT_ARCHIVE_MEDIA_ROUTE_PREFIX, AgentArchive } from "./AgentArchive.ts";

const PDF = "application/pdf";
const INLINE_MIME_TYPE = /^(?:image|video|audio)\/[\w.+-]+$/;

/** Everything else is a download: a file from a chat must never run as a page on this origin. */
const isInline = (mimeType: string) =>
  mimeType === PDF || (INLINE_MIME_TYPE.test(mimeType) && !/svg|xml/.test(mimeType));

const notFound = HttpServerResponse.text("Not Found", {
  status: 404,
  headers: { "cache-control": "private, no-store", "x-content-type-options": "nosniff" },
});

/** The signed token is the credential, as for app downloads and asset URLs. */
export const layerMediaRoute = HttpRouter.add(
  "GET",
  `${AGENT_ARCHIVE_MEDIA_ROUTE_PREFIX}/*`,
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const token = Option.match(requestUrl(request), {
      onNone: () => "",
      onSome: (url) => url.pathname.slice(`${AGENT_ARCHIVE_MEDIA_ROUTE_PREFIX}/`.length),
    });
    const archive = yield* AgentArchive;
    const opened = yield* Effect.option(archive.openMedia(token));
    if (Option.isNone(opened)) return notFound;
    const { name, path } = opened.value;
    const mimeType = opened.value.mimeType.split(";")[0]!.trim().toLowerCase();
    const inline = isInline(mimeType);
    const response = yield* assetFileResponse(
      inline ? { path, mimeType } : { path, fileName: name, download: true },
      request.headers.range,
      request.headers["if-range"],
      request.method === "HEAD" ? "HEAD" : "GET",
    ).pipe(Effect.orElseSucceed(() => notFound));
    return HttpServerResponse.setHeaders(response, {
      "cache-control": "private, no-store",
      ...(inline
        ? {
            "content-disposition": downloadContentDisposition(name).replace("attachment", "inline"),
          }
        : {}),
      // Chrome refuses to show a PDF in a sandboxed document; its viewer runs nothing on this origin.
      ...(mimeType === PDF ? {} : { "content-security-policy": "default-src 'none'; sandbox" }),
    });
  }),
  { redactedParams: ["*"] },
);
