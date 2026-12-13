import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import { AgentAppInvalidError } from "@t3tools/contracts";

import { requestUrl } from "../requestUrl.ts";
import {
  AGENT_APP_DOWNLOAD_ROUTE_PREFIX,
  AGENT_APP_UPLOAD_ROUTE_PREFIX,
  AgentApps,
} from "./AgentApps.ts";

// The signed token is the credential, as for attachment uploads and asset URLs.
const SIGNED_URL_ROUTE_OPTIONS = { redactedParams: ["*"] };

const tokenAfter = (prefix: string) =>
  Effect.map(HttpServerRequest.HttpServerRequest, (request) =>
    requestUrl(request).pipe(
      Option.map((url) => url.pathname.slice(`${prefix}/`.length)),
      Option.filter((token) => token.length > 0 && !token.includes("/")),
    ),
  );

const STATUS_BY_TAG = {
  AgentAppNotFoundError: 404,
  AgentAppInvalidError: 400,
  AgentAppTooLargeError: 413,
  AgentAppCredentialMissingError: 400,
  AgentAppRequestFailedError: 400,
} as const;

export const layerUploadRoute = HttpRouter.add(
  "POST",
  `${AGENT_APP_UPLOAD_ROUTE_PREFIX}/*`,
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const token = yield* tokenAfter(AGENT_APP_UPLOAD_ROUTE_PREFIX);
    if (Option.isNone(token)) return HttpServerResponse.text("Not Found", { status: 404 });
    const apps = yield* AgentApps;
    // Keep the request stream in the route scope until the response is sent.
    const bodyPull = yield* Stream.toPull(request.stream);
    const body = Stream.fromPull(Effect.succeed(bodyPull)).pipe(
      Stream.mapError(() => new AgentAppInvalidError({ reason: "The upload was interrupted." })),
    );
    return yield* apps.receiveUpload(token.value, body).pipe(
      Effect.map((file) => HttpServerResponse.jsonUnsafe(file, { status: 201 })),
      Effect.catch((error) =>
        Effect.succeed(
          HttpServerResponse.text(error.message, { status: STATUS_BY_TAG[error._tag] }),
        ),
      ),
    );
  }),
  SIGNED_URL_ROUTE_OPTIONS,
);

export const layerDownloadRoute = HttpRouter.add(
  "GET",
  `${AGENT_APP_DOWNLOAD_ROUTE_PREFIX}/*`,
  Effect.gen(function* () {
    const token = yield* tokenAfter(AGENT_APP_DOWNLOAD_ROUTE_PREFIX);
    if (Option.isNone(token)) return HttpServerResponse.text("Not Found", { status: 404 });
    const apps = yield* AgentApps;
    const fs = yield* FileSystem.FileSystem;
    const opened = yield* Effect.option(apps.openDownload(token.value));
    if (Option.isNone(opened)) return HttpServerResponse.text("Not Found", { status: 404 });
    const { file, path } = opened.value;
    return HttpServerResponse.stream(fs.stream(path), {
      status: 200,
      contentType: file.mimeType,
      contentLength: file.sizeBytes,
      headers: {
        "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`,
        "cache-control": "private, no-store",
        "x-content-type-options": "nosniff",
        // App files are user and remote content; never let one run on this origin.
        "content-security-policy": "default-src 'none'; sandbox",
      },
    });
  }),
  SIGNED_URL_ROUTE_OPTIONS,
);
