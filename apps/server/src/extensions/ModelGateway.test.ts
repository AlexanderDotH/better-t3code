import { NodeHttpServer } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { ProjectId, ProviderInstanceId, TextGenerationError } from "@t3tools/contracts";
import type { AgentAppGenerationInput } from "@t3tools/provider-core/server/textGeneration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import { TestClock } from "effect/testing";
import { HttpBody, HttpClient, HttpRouter, HttpServer } from "effect/http";
import * as NetAddress from "effect/net/NetAddress";
import * as McpHttpServer from "../mcp/McpHttpServer.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import {
  ExtensionModelGateway,
  layerWithOptions,
  type ExtensionModelGatewayOptions,
} from "./ModelGateway.ts";

const project = ProjectId.make("project");
const other = ProjectId.make("other");
const modelSelection = {
  instanceId: ProviderInstanceId.make("codex"),
  model: "gpt-test",
};

type Reply = (input: AgentAppGenerationInput) => Effect.Effect<string, TextGenerationError>;

function harness(
  options: ExtensionModelGatewayOptions = {},
  reply: Reply = () => Effect.succeed("answer"),
) {
  const runs: AgentAppGenerationInput[] = [];
  const layer = layerWithOptions(options).pipe(
    Layer.provide(
      Layer.mock(TextGeneration.TextGeneration)({
        runAgentApp: (input) => {
          runs.push(input);
          return reply(input);
        },
      }),
    ),
    Layer.provide(ServerSettings.layerTest({ textGenerationModelSelection: modelSelection })),
    Layer.provide(
      Layer.mock(HttpServer.HttpServer)({
        address: NetAddress.inetAddressFromIpStringUnsafe("127.0.0.1", 3773),
      }),
    ),
  );
  return { layer, runs };
}

it.effect("issues opaque tokens and enforces the project allowlist and revocation", () => {
  const { layer, runs } = harness({ dailyBudget: 10 });
  return Effect.gen(function* () {
    const gateway = yield* ExtensionModelGateway;
    expect(gateway.url).toBe("http://127.0.0.1:3773/internal/model/complete");
    const token = gateway.issue({ extension: "@a/b", digest: "d1", projects: [project] });
    expect(token.length).toBeGreaterThan(20);
    expect(token).not.toContain("@a/b");

    const invalid = yield* Effect.flip(
      gateway.complete("not-a-token", { projectId: project, prompt: "hi" }),
    );
    expect(invalid.code).toBe("invalid_token");

    const result = yield* gateway.complete(token, {
      projectId: project,
      prompt: "hi",
      instructions: "be brief",
    });
    expect(result).toEqual({ text: "answer", model: "gpt-test" });
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({
      cwd: process.cwd(),
      projectId: project,
      modelSelection,
      prompt: "be brief\n\nhi",
      webSearch: false,
      exactModel: true,
    });

    const denied = yield* Effect.flip(gateway.complete(token, { projectId: other, prompt: "hi" }));
    expect(denied.code).toBe("project_not_allowed");

    gateway.setProjects(token, [other]);
    expect((yield* gateway.complete(token, { projectId: other, prompt: "hi" })).text).toBe(
      "answer",
    );
    const moved = yield* Effect.flip(gateway.complete(token, { projectId: project, prompt: "hi" }));
    expect(moved.code).toBe("project_not_allowed");

    gateway.revoke(token);
    const revoked = yield* Effect.flip(gateway.complete(token, { projectId: other, prompt: "hi" }));
    expect(revoked.code).toBe("invalid_token");
    expect(runs).toHaveLength(2);
  }).pipe(Effect.provide(layer));
});

it.effect("caps prompt size and calls per token per day", () => {
  let now = Date.UTC(2026, 0, 1, 12);
  const { layer, runs } = harness({ dailyBudget: 2, maxPromptChars: 10, now: () => now });
  return Effect.gen(function* () {
    const gateway = yield* ExtensionModelGateway;
    const token = gateway.issue({ extension: "@a/b", digest: "d1", projects: [project] });

    const empty = yield* Effect.flip(gateway.complete(token, { projectId: project, prompt: "  " }));
    expect(empty.code).toBe("invalid_request");
    const tooLong = yield* Effect.flip(
      gateway.complete(token, { projectId: project, prompt: "x".repeat(11) }),
    );
    expect(tooLong.code).toBe("prompt_too_large");

    expect((yield* gateway.complete(token, { projectId: project, prompt: "one" })).text).toBe(
      "answer",
    );
    expect((yield* gateway.complete(token, { projectId: project, prompt: "two" })).text).toBe(
      "answer",
    );
    const exhausted = yield* Effect.flip(
      gateway.complete(token, { projectId: project, prompt: "three" }),
    );
    expect(exhausted.code).toBe("budget_exceeded");

    now += 24 * 60 * 60 * 1000;
    expect((yield* gateway.complete(token, { projectId: project, prompt: "next" })).text).toBe(
      "answer",
    );
    expect(runs).toHaveLength(3);
  }).pipe(Effect.provide(layer));
});

it.effect("maps model failures and timeouts to clean errors without leaking prompts", () => {
  const failed = harness({}, () =>
    Effect.fail(
      new TextGenerationError({ operation: "runAgentApp", detail: "provider said: secret prompt" }),
    ),
  );
  return Effect.gen(function* () {
    const failedGateway = yield* ExtensionModelGateway;
    const token = failedGateway.issue({ extension: "@a/b", digest: "d1", projects: [project] });
    const error = yield* Effect.flip(
      failedGateway.complete(token, { projectId: project, prompt: "secret prompt" }),
    );
    expect(error.code).toBe("model_unavailable");
    expect(error.message).toBe("The model request failed.");
    expect(error.message).not.toContain("secret");
  }).pipe(Effect.provide(failed.layer));
});

it.effect("times out a hanging model request cleanly", () => {
  const hanging = harness({ timeoutMs: 50 }, () => Effect.never);
  return Effect.gen(function* () {
    const gateway = yield* ExtensionModelGateway;
    const token = gateway.issue({ extension: "@a/b", digest: "d1", projects: [project] });
    const fiber = yield* Effect.forkChild(
      gateway.complete(token, { projectId: project, prompt: "wait" }),
      { startImmediately: true },
    );
    yield* TestClock.adjust("100 millis");
    const timedOut = yield* Effect.flip(Fiber.join(fiber));
    expect(timedOut.code).toBe("model_unavailable");
    expect(timedOut.message).toBe("The model request timed out.");
  }).pipe(Effect.provide(hanging.layer));
});

it.effect("serves completions over loopback", () => {
  const { layer, runs } = harness({ dailyBudget: 10 });
  return Effect.gen(function* () {
    const gateway = yield* ExtensionModelGateway;
    const token = gateway.issue({ extension: "@a/b", digest: "d1", projects: [project] });
    yield* HttpRouter.serve(
      McpHttpServer.ModelCompleteRouteLive.pipe(
        Layer.provide(Layer.succeed(ExtensionModelGateway, gateway)),
      ),
      { disableListenLog: true, disableLogger: true },
    ).pipe(Layer.build);
    const httpClient = yield* HttpClient.HttpClient;
    const post = (body: unknown, headers: Record<string, string> = {}) =>
      httpClient
        .post("/internal/model/complete", {
          headers,
          body: HttpBody.text(JSON.stringify(body), "application/json"),
        })
        .pipe(
          Effect.flatMap((response) =>
            response.json.pipe(
              Effect.map((json) => ({
                status: response.status,
                cacheControl: response.headers["cache-control"],
                body: json,
              })),
            ),
          ),
        );
    const input = { projectId: project, prompt: "hello" };

    expect(yield* post(input)).toEqual({
      status: 401,
      cacheControl: "no-store",
      body: { error: "invalid_token", message: "A valid model token is required." },
    });
    expect(
      yield* post(input, { authorization: "Bearer wrong", "x-forwarded-host": "t3.example" }),
    ).toEqual({
      status: 403,
      cacheControl: "no-store",
      body: { error: "forwarded_request" },
    });
    expect(yield* post({ prompt: "hello" }, { authorization: `Bearer ${token}` })).toEqual({
      status: 400,
      cacheControl: "no-store",
      body: {
        error: "invalid_request",
        message: "Expected { projectId, prompt, instructions? }.",
      },
    });
    expect(
      yield* post({ projectId: other, prompt: "hello" }, { authorization: `Bearer ${token}` }),
    ).toMatchObject({ status: 403, body: { error: "project_not_allowed" } });
    expect(yield* post(input, { authorization: `Bearer ${token}` })).toEqual({
      status: 200,
      cacheControl: "no-store",
      body: { text: "answer", model: "gpt-test" },
    });
    expect(runs).toHaveLength(1);
  }).pipe(Effect.provide(layer.pipe(Layer.provideMerge(NodeHttpServer.layerTest))));
});

it.effect("reports 503 from the completion route when no gateway is available", () =>
  Effect.gen(function* () {
    yield* HttpRouter.serve(McpHttpServer.ModelCompleteRouteLive, {
      disableListenLog: true,
      disableLogger: true,
    }).pipe(Layer.build);
    const httpClient = yield* HttpClient.HttpClient;
    const response = yield* httpClient
      .post("/internal/model/complete", {
        headers: { authorization: "Bearer anything" },
        body: HttpBody.text(
          JSON.stringify({ projectId: project, prompt: "hello" }),
          "application/json",
        ),
      })
      .pipe(Effect.flatMap((result) => result.json));
    expect(response).toEqual({
      error: "model_gateway_unavailable",
      message: "The extension model gateway is unavailable.",
    });
  }).pipe(Effect.provide(NodeHttpServer.layerTest)),
);
