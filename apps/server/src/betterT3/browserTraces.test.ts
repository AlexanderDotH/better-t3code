import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { AuthOrchestrationOperateScope, AuthSessionId } from "@t3tools/contracts";
import { layerOtlpSerialization } from "@t3tools/shared/observability";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { HttpClient, HttpClientResponse, HttpRouter, HttpServerRequest } from "effect/http";
import { describe } from "vite-plus/test";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as ServerConfig from "../config.ts";
import { layerOtlpTracesProxyRoute } from "../http.ts";
import * as BrowserTraceCollector from "../observability/BrowserTraceCollector.ts";

const layerConfig = ServerConfig.layerTest(process.cwd(), { prefix: "browser-traces-test-" }).pipe(
  Layer.provideMerge(NodeServices.layer),
);

/** Sends one body to the trace route and lists what it recorded and forwarded. */
const postTraces = Effect.fnUntraced(function* (body: unknown) {
  const recorded: Array<number> = [];
  const forwarded: Array<unknown> = [];
  const config = yield* ServerConfig.ServerConfig;
  const route = yield* HttpRouter.toHttpEffect(layerOtlpTracesProxyRoute);
  const response = yield* route.pipe(
    Effect.provideService(
      HttpServerRequest.HttpServerRequest,
      HttpServerRequest.fromWeb(
        new Request("https://backend.example/api/observability/v1/traces", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
      ),
    ),
    Effect.provide([
      ServerConfig.layer({ ...config, otlpTracesUrl: "https://collector.example/v1/traces" }),
      Layer.mock(EnvironmentAuth.EnvironmentAuth, {
        authenticateHttpRequest: () =>
          Effect.succeed({
            sessionId: AuthSessionId.make("browser-traces-test"),
            subject: "browser-traces-test",
            method: "bearer-access-token",
            scopes: [AuthOrchestrationOperateScope],
          }),
      }),
      Layer.mock(BrowserTraceCollector.BrowserTraceCollector, {
        record: (records) =>
          Effect.sync(() => {
            recorded.push(records.length);
          }),
      }),
      Layer.succeed(
        HttpClient.HttpClient,
        HttpClient.make((request) =>
          Effect.promise(async () => {
            forwarded.push(
              request.body._tag === "Uint8Array"
                ? JSON.parse(new TextDecoder().decode(request.body.body))
                : request.body._tag,
            );
            return HttpClientResponse.fromWeb(request, new Response(null, { status: 200 }));
          }),
        ),
      ),
      layerOtlpSerialization("http/json"),
    ]),
  );
  return { status: response.status, recorded, forwarded };
});

describe("browser OTLP trace ingestion", () => {
  it.effect("rejects malformed payloads before recording or forwarding them", () =>
    Effect.gen(function* () {
      expect(yield* postTraces({ resourceSpans: [{}] })).toEqual({
        status: 400,
        recorded: [],
        forwarded: [],
      });
      expect(yield* postTraces({ resourceSpans: [{ scopeSpans: [{ spans: [null] }] }] })).toEqual({
        status: 400,
        recorded: [],
        forwarded: [],
      });
    }).pipe(Effect.provide(layerConfig)),
  );

  it.effect("records and forwards a valid empty OTLP envelope", () =>
    Effect.gen(function* () {
      const body = { resourceSpans: [] };
      expect(yield* postTraces(body)).toEqual({ status: 204, recorded: [0], forwarded: [body] });
    }).pipe(Effect.provide(layerConfig)),
  );
});
