import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { FetchHttpClient, HttpClient, HttpClientError, HttpClientResponse } from "effect/http";

import {
  FIREWORKS_BASE_URL,
  FIREWORKS_SERVERLESS_MODELS_URL,
  OPENAI_COMPATIBLE_PROFILES,
} from "./OpenAiCompatibleProfile.ts";
import { makeOpenAiCompatibleTransport } from "./OpenAiCompatibleTransport.ts";

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const BASE_URL = "http://127.0.0.1:1234/proxy/local-api";
const round = { model: "manual/model.gguf", instructions: "", history: [], tools: [] };
const encoder = new TextEncoder();
const textFrame = 'data: {"choices":[{"index":0,"delta":{"content":"first"}}]}\n\n';
const completedFrames = `${textFrame}data: {"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n`;

const makeTransport = (client: HttpClient.HttpClient) =>
  makeOpenAiCompatibleTransport({
    baseUrl: BASE_URL,
    resolveApiKey: Effect.succeedNone,
  }).pipe(Effect.provideService(HttpClient.HttpClient, client));
const makeFireworksTransport = (client: HttpClient.HttpClient) =>
  makeOpenAiCompatibleTransport({
    baseUrl: FIREWORKS_BASE_URL,
    resolveApiKey: Effect.succeedSome(Redacted.make("fw_test_key")),
    profile: OPENAI_COMPATIBLE_PROFILES.fireworks,
  }).pipe(Effect.provideService(HttpClient.HttpClient, client));

describe("OpenAI-compatible transport", () => {
  it.effect(
    "preserves proxy paths and applies current credentials without ambient auth or redirects",
    () =>
      Effect.gen(function* () {
        const requests: Array<{ url: string; options: RequestInit | undefined }> = [];
        const key = yield* Ref.make(Option.some(Redacted.make("first-key")));
        const transport = yield* makeOpenAiCompatibleTransport({
          baseUrl: `${BASE_URL}/`,
          resolveApiKey: Ref.get(key),
        }).pipe(Effect.provide(FetchHttpClient.layer));
        const fetch: typeof globalThis.fetch = Object.assign(
          (input: string | Request | URL, options?: RequestInit) => {
            requests.push({ url: String(input), options });
            return Promise.resolve(Response.json({ data: [{ id: "manual/model.gguf" }] }));
          },
          { preconnect: () => undefined },
        );
        yield* transport.listModels.pipe(Effect.provideService(FetchHttpClient.Fetch, fetch));
        yield* Ref.set(key, Option.some(Redacted.make("replacement-key")));
        yield* transport.listModels.pipe(Effect.provideService(FetchHttpClient.Fetch, fetch));
        yield* Ref.set(key, Option.none());
        yield* transport.listModels.pipe(Effect.provideService(FetchHttpClient.Fetch, fetch));

        expect(requests.map(({ url }) => url)).toEqual(Array(3).fill(`${BASE_URL}/models`));
        expect(
          requests.map(({ options }) => new Headers(options?.headers).get("authorization")),
        ).toEqual(["Bearer first-key", "Bearer replacement-key", null]);
        for (const { options } of requests) {
          expect(options).toMatchObject({ method: "GET", redirect: "manual", credentials: "omit" });
        }
      }),
  );

  it.effect("can stream a manually selected model after a missing catalog route", () =>
    Effect.gen(function* () {
      const requests: Array<string> = [];
      const transport = yield* makeTransport(
        HttpClient.make((request) => {
          requests.push(request.url);
          return Effect.succeed(
            HttpClientResponse.fromWeb(
              request,
              request.method === "GET"
                ? new Response(null, { status: 404 })
                : new Response(completedFrames, {
                    headers: { "content-type": "text/event-stream" },
                  }),
            ),
          );
        }),
      );
      expect(yield* transport.listModels.pipe(Effect.flip)).toMatchObject({
        category: "catalog-not-found",
      });
      const events = yield* transport.streamRound(round).pipe(Stream.runCollect);
      expect(events.at(-1)).toMatchObject({
        type: "completed",
        model: round.model,
        assistantText: "first",
      });
      expect(requests).toEqual([`${BASE_URL}/models`, `${BASE_URL}/chat/completions`]);
    }),
  );

  it.effect("streams Open Responses rounds and explains endpoints without /responses", () =>
    Effect.gen(function* () {
      const requests: Array<{ url: string; body: unknown }> = [];
      const frames = [
        { type: "response.output_text.delta", delta: "first" },
        {
          type: "response.completed",
          response: {
            model: "served/model",
            status: "completed",
            output: [
              { type: "reasoning", id: "r1", summary: [], encrypted_content: "opaque" },
              {
                type: "message",
                role: "assistant",
                content: [{ type: "output_text", text: "first" }],
              },
            ],
            usage: { input_tokens: 3, output_tokens: 1, total_tokens: 4 },
          },
        },
      ];
      const transport = yield* makeOpenAiCompatibleTransport({
        baseUrl: BASE_URL,
        protocol: "responses",
        resolveApiKey: Effect.succeedNone,
      }).pipe(
        Effect.provideService(
          HttpClient.HttpClient,
          HttpClient.make((request) => {
            const body = request.body._tag === "Uint8Array" ? request.body.body : undefined;
            requests.push({
              url: request.url,
              body: body && JSON.parse(new TextDecoder().decode(body)),
            });
            return Effect.succeed(
              HttpClientResponse.fromWeb(
                request,
                requests.length === 1
                  ? new Response(frames.map((frame) => `data: ${encodeJson(frame)}\n\n`).join(""))
                  : new Response("404 page not found", { status: 404 }),
              ),
            );
          }),
        ),
      );
      const tools = [{ name: "status", parameters: { type: "object" } }];
      const events = yield* transport.streamRound({ ...round, tools }).pipe(Stream.runCollect);
      const missing = yield* transport.streamRound(round).pipe(Stream.runCollect, Effect.flip);

      expect(requests[0]).toMatchObject({
        url: `${BASE_URL}/responses`,
        body: { stream: true, store: false, tools: [{ type: "function", strict: false }] },
      });
      expect(events.at(-1)).toMatchObject({
        type: "completed",
        model: "served/model",
        assistantText: "first",
        usage: { inputTokens: 3, outputTokens: 1, totalTokens: 4 },
        historyItems: [{ type: "assistant", outputItems: frames[1]!.response!.output }],
      });
      expect(missing).toMatchObject({ operation: "responses", category: "protocol-not-supported" });
    }),
  );

  it.effect(
    "distinguishes rejected keys, models, tools and HTTP failures without returning upstream secrets",
    () =>
      Effect.gen(function* () {
        const cases = [
          { status: 401, category: undefined },
          { status: 403, category: undefined },
          { status: 404, category: "model-not-found" },
          {
            status: 400,
            category: "model-not-found",
            body: { error: { code: "model_not_found" } },
          },
          {
            status: 400,
            category: "tools-not-supported",
            body: { error: { message: "This model does not support tools: secret-key" } },
          },
          {
            status: 400,
            category: "tools-not-supported",
            body: { error: "This model does not support tools: secret-key" },
          },
          {
            status: 400,
            category: "tools-not-supported",
            body: {
              error: {
                message:
                  "auto tool choice requires --enable-auto-tool-choice and --tool-call-parser to be set",
              },
            },
          },
          {
            status: 400,
            category: "invalid-request",
            body: {
              error: { message: "Invalid tools[0].function.parameters: expected an object" },
            },
          },
          { status: 422, category: "invalid-request" },
          { status: 408, category: "timeout" },
          { status: 504, category: "timeout" },
          { status: 429, category: "rate-limit" },
          { status: 500, category: "service-unavailable" },
        ];
        for (const { status, category, body } of cases) {
          const transport = yield* makeTransport(
            HttpClient.make((request) =>
              Effect.succeed(
                HttpClientResponse.fromWeb(
                  request,
                  Response.json(body ?? { error: "secret-key" }, {
                    status,
                    headers: { "retry-after": "17" },
                  }),
                ),
              ),
            ),
          );
          const error = yield* transport.streamRound(round).pipe(Stream.runCollect, Effect.flip);
          expect(error).toMatchObject({
            status,
            ...(category === undefined
              ? { _tag: "OpenAiCompatibleAuthenticationError" }
              : { category }),
          });
          if (status === 429) expect(error).toMatchObject({ retryAfterSeconds: 17 });
          expect(encodeJson(error)).not.toContain("secret-key");
        }
      }),
  );

  it.effect("reads the Fireworks plan catalog and sends its chat extras", () =>
    Effect.gen(function* () {
      const requests: Array<{ url: string; authorization?: string; body: unknown }> = [];
      const transport = yield* makeFireworksTransport(
        HttpClient.make((request) => {
          const body = request.body._tag === "Uint8Array" ? request.body.body : undefined;
          requests.push({
            url: request.url,
            ...(request.headers.authorization === undefined
              ? {}
              : { authorization: request.headers.authorization }),
            body: body && JSON.parse(new TextDecoder().decode(body)),
          });
          return Effect.succeed(
            HttpClientResponse.fromWeb(
              request,
              request.method === "GET"
                ? Response.json({
                    object: "list",
                    data: [
                      {
                        id: "firerouter/auto",
                        object: "model",
                        kind: "router",
                        usage_identifier: "auto",
                        aliases: ["firerouter/auto"],
                        display_name: "FireRouter Auto",
                        pricing_mode: "selected_model",
                      },
                    ],
                  })
                : new Response(completedFrames),
            ),
          );
        }),
      );
      expect(yield* transport.listModels).toMatchObject([{ id: "auto", name: "FireRouter Auto" }]);
      yield* transport
        .streamRound({
          ...round,
          model: "auto",
          history: [{ type: "assistant", content: "", reasoning: "think" }],
          reasoningEffort: "max",
          promptCacheKey: "thread-1",
        })
        .pipe(Stream.runCollect);

      expect(requests).toMatchObject([
        { url: FIREWORKS_SERVERLESS_MODELS_URL, authorization: "Bearer fw_test_key" },
        {
          url: `${FIREWORKS_BASE_URL}/chat/completions`,
          authorization: "Bearer fw_test_key",
          body: {
            model: "auto",
            messages: [{ role: "assistant", reasoning_content: "think" }],
            stream_options: { include_usage: true },
            reasoning_effort: "max",
            prompt_cache_key: "thread-1",
          },
        },
      ]);
    }),
  );

  it.effect("maps Fireworks plan and billing statuses without treating them as rejected keys", () =>
    Effect.gen(function* () {
      const cases = [
        {
          operation: "chat",
          status: 403,
          body: {
            error: {
              message:
                'Your Nexus plan includes the Nexus router (firerouter, nexus or auto) and Claude and GPT models. Model "glm-5p3" is not included.',
              param: "model",
              code: "FORBIDDEN",
              type: "error",
            },
          },
          expected: {
            category: "model-not-allowed",
            message:
              'Your Fireworks plan does not include this model. Choose Nexus Auto (auto) or a model your plan includes. Your Nexus plan includes the Nexus router (firerouter, nexus or auto) and Claude and GPT models. Model "glm-5p3" is not included.',
          },
        },
        { operation: "models", status: 403, expected: { category: "catalog-not-found" } },
        { operation: "chat", status: 402, expected: { category: "payment-required" } },
        { operation: "models", status: 412, expected: { category: "account-suspended" } },
        {
          operation: "chat",
          status: 401,
          expected: { _tag: "OpenAiCompatibleAuthenticationError" },
        },
      ];
      for (const { operation, status, body, expected } of cases) {
        const transport = yield* makeFireworksTransport(
          HttpClient.make((request) =>
            Effect.succeed(
              HttpClientResponse.fromWeb(
                request,
                Response.json(body ?? { error: "secret-key" }, { status }),
              ),
            ),
          ),
        );
        const error =
          operation === "models"
            ? yield* Effect.flip(transport.listModels)
            : yield* transport.streamRound(round).pipe(Stream.runCollect, Effect.flip);
        expect(error).toMatchObject({ status, ...expected });
        expect(encodeJson(error)).not.toContain("secret-key");
      }
    }),
  );

  it.effect(
    "rejects redirects and transport failures without exposing response bodies or request headers",
    () =>
      Effect.gen(function* () {
        for (const redirect of [true, false]) {
          let calls = 0;
          const transport = yield* makeTransport(
            HttpClient.make((request) => {
              calls++;
              return redirect
                ? Effect.succeed(
                    HttpClientResponse.fromWeb(
                      request,
                      new Response("secret-key", {
                        status: 307,
                        headers: { location: "https://other.example/steal" },
                      }),
                    ),
                  )
                : Effect.fail(
                    new HttpClientError.HttpClientError({
                      reason: new HttpClientError.TransportError({ request, cause: "secret-key" }),
                    }),
                  );
            }),
          );
          const error = yield* transport.listModels.pipe(Effect.flip);
          expect(error).toMatchObject(
            redirect
              ? { _tag: "OpenAiCompatibleTransportSecurityError" }
              : { _tag: "OpenAiCompatibleHttpError", category: "network" },
          );
          expect(encodeJson(error)).not.toContain("secret-key");
          expect(calls).toBe(1);
        }
      }),
  );

  it.effect("does not send requests canceled before or after constructing the stream", () =>
    Effect.gen(function* () {
      let calls = 0;
      const transport = yield* makeTransport(
        HttpClient.make((request) => {
          calls++;
          return Effect.succeed(HttpClientResponse.fromWeb(request, new Response(completedFrames)));
        }),
      );
      for (const abortBeforeConstruction of [true, false]) {
        // @effect-diagnostics-next-line abortControllerInEffect:off -- This test drives cancellation of an external request signal.
        const controller = new AbortController();
        if (abortBeforeConstruction) controller.abort();
        const stream = transport.streamRound({ ...round, signal: controller.signal });
        controller.abort();
        expect(yield* stream.pipe(Stream.runCollect)).toEqual([]);
      }
      expect(calls).toBe(0);
    }),
  );

  it.effect("cancels an active response body after the last delivered delta", () =>
    Effect.gen(function* () {
      let cancelled = false;
      const transport = yield* makeTransport(
        HttpClient.make((request) =>
          Effect.succeed(
            HttpClientResponse.fromWeb(
              request,
              new Response(
                new ReadableStream<Uint8Array>({
                  start(controller) {
                    controller.enqueue(encoder.encode(textFrame));
                  },
                  cancel() {
                    cancelled = true;
                  },
                }),
              ),
            ),
          ),
        ),
      );
      // @effect-diagnostics-next-line abortControllerInEffect:off -- This test drives cancellation of an external request signal.
      const controller = new AbortController();
      const events = yield* transport.streamRound({ ...round, signal: controller.signal }).pipe(
        Stream.tap(() => Effect.sync(() => controller.abort())),
        Stream.runCollect,
      );
      expect(events).toEqual([{ type: "contentDelta", kind: "assistant", delta: "first" }]);
      expect(cancelled).toBe(true);
    }),
  );

  it.effect("aborts outstanding HTTP requests on cancellation and the request timeout", () =>
    Effect.gen(function* () {
      for (const timeout of [false, true]) {
        const started = yield* Deferred.make<void>();
        let requestSignal: AbortSignal | undefined;
        const transport = yield* makeTransport(
          HttpClient.make((_request, _url, signal) =>
            Effect.gen(function* () {
              requestSignal = signal;
              yield* Deferred.succeed(started, undefined);
              return yield* Effect.never;
            }),
          ),
        );
        // @effect-diagnostics-next-line abortControllerInEffect:off -- This test drives cancellation of an external request signal.
        const controller = new AbortController();
        const result = yield* transport
          .streamRound({ ...round, signal: controller.signal })
          .pipe(Stream.runCollect, Effect.result, Effect.forkChild);
        yield* Deferred.await(started);
        if (timeout) {
          // A slow first token holds the headers back well past the catalog's 30 seconds.
          yield* TestClock.adjust("4 minutes");
          expect(requestSignal?.aborted).toBe(false);
          yield* TestClock.adjust("1 minute");
        } else controller.abort();
        const completion = yield* Fiber.join(result);
        expect(completion).toMatchObject(
          timeout
            ? { _tag: "Failure", failure: { category: "timeout" } }
            : { _tag: "Success", success: [] },
        );
        expect(requestSignal?.aborted).toBe(true);
      }
    }),
  );

  it.effect("times out and cancels an idle response body", () =>
    Effect.gen(function* () {
      const received = yield* Deferred.make<void>();
      let cancelled = false;
      const transport = yield* makeTransport(
        HttpClient.make((request) =>
          Effect.succeed(
            HttpClientResponse.fromWeb(
              request,
              new Response(
                new ReadableStream<Uint8Array>({
                  start(controller) {
                    controller.enqueue(encoder.encode(textFrame));
                  },
                  cancel() {
                    cancelled = true;
                  },
                }),
              ),
            ),
          ),
        ),
      );
      const result = yield* transport.streamRound(round).pipe(
        Stream.tap(() => Deferred.succeed(received, undefined)),
        Stream.runCollect,
        Effect.flip,
        Effect.forkChild,
      );
      yield* Deferred.await(received);
      yield* TestClock.adjust("5 minutes");
      expect(yield* Fiber.join(result)).toMatchObject({ category: "timeout" });
      expect(cancelled).toBe(true);
    }),
  );
});
