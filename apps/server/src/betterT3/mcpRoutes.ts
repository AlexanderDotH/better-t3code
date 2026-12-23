import { ProjectId, ProviderDriverKind, VaultScriptReadInput } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import { parseBearerToken } from "../auth/EnvironmentAuth.ts";
import { ExtensionModelGateway, MODEL_COMPLETE_PATH } from "../extensions/ModelGateway.ts";
import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as ResourceProtection from "../resourceProtection/SubagentResourceGovernor.ts";
import * as OnePasswordVault from "../secrets/OnePasswordVault.ts";
import { VAULT_SCRIPT_READ_PATH } from "./mcpCredentials.ts";

const CodexResourceLifecycleId = Schema.String.check(
  Schema.isNonEmpty(),
  Schema.isMaxLength(4_096),
);
const CodexResourceConfigurationKey = Schema.String.check(
  Schema.isNonEmpty(),
  Schema.isMaxLength(4_096),
);
const CodexResourceAction = Schema.Union([
  Schema.Struct({
    action: Schema.Literal("admit-root-turn"),
    configurationKey: CodexResourceConfigurationKey,
    lifecycleId: CodexResourceLifecycleId,
  }),
  Schema.Struct({
    action: Schema.Literal("release-root-turn"),
    lifecycleId: CodexResourceLifecycleId,
  }),
  Schema.Struct({
    action: Schema.Literal("admit-subagent"),
    configurationKey: CodexResourceConfigurationKey,
    lifecycleId: CodexResourceLifecycleId,
  }),
  Schema.Struct({
    action: Schema.Literal("confirm-subagent"),
    configurationKey: CodexResourceConfigurationKey,
    agentId: CodexResourceLifecycleId,
  }),
  Schema.Struct({
    action: Schema.Literal("release-subagent"),
    agentId: CodexResourceLifecycleId,
  }),
]);
const decodeCodexResourceAction = Schema.decodeUnknownOption(CodexResourceAction);

const CodexResourceAdmissionRouteLive = HttpRouter.add(
  "POST",
  "/internal/resource-protection/codex-admit",
  Effect.gen(function* () {
    const invocation = yield* McpInvocationContext.McpInvocationContext;
    const request = yield* HttpServerRequest.HttpServerRequest;
    if (invocation.thread === undefined || !invocation.capabilities.has("workspace"))
      return HttpServerResponse.jsonUnsafe(
        { error: "thread_credential_required" },
        { status: 403 },
      );
    const governor = Option.getOrUndefined(
      yield* Effect.serviceOption(ResourceProtection.SubagentResourceGovernor),
    );
    if (!governor) {
      return HttpServerResponse.jsonUnsafe(
        { admitted: false, state: "unavailable" },
        { status: 503, headers: { "cache-control": "no-store" } },
      );
    }
    const action = Option.getOrUndefined(
      decodeCodexResourceAction(yield* request.json.pipe(Effect.orElseSucceed(() => undefined))),
    );
    if (!action) {
      return HttpServerResponse.jsonUnsafe(
        { error: "invalid_resource_protection_action" },
        { status: 400, headers: { "cache-control": "no-store" } },
      );
    }

    const owner = {
      threadId: invocation.thread!.threadId,
      provider: ProviderDriverKind.make("codex"),
      providerInstanceId: invocation.thread!.providerInstanceId,
    } as const;
    let admitted = true;
    switch (action.action) {
      case "admit-root-turn":
        admitted = yield* governor.awaitAdmission({
          ...owner,
          configurationKey: `root-turn:${action.configurationKey}`,
          retention: { kind: "root-turn", lifecycleId: action.lifecycleId },
        });
        break;
      case "release-root-turn":
        yield* governor.releaseRootTurn({ ...owner, lifecycleId: action.lifecycleId });
        break;
      case "admit-subagent":
        admitted = yield* governor.awaitAdmission({
          ...owner,
          configurationKey: `subagent:${action.configurationKey}`,
          retention: { kind: "subagent", lifecycleId: action.lifecycleId },
        });
        break;
      case "confirm-subagent":
        yield* governor.confirmSubagent({
          ...owner,
          configurationKey: `subagent:${action.configurationKey}`,
          agentId: action.agentId,
        });
        break;
      case "release-subagent":
        yield* governor.releaseSubagent({ ...owner, agentId: action.agentId });
        break;
    }
    return HttpServerResponse.jsonUnsafe(
      { admitted },
      {
        status: admitted ? 200 : 409,
        headers: { "cache-control": "no-store" },
      },
    );
  }),
);

const decodeVaultScriptRead = Schema.decodeUnknownOption(VaultScriptReadInput);
const noStoreJson = (body: unknown, status: number) =>
  HttpServerResponse.jsonUnsafe(body, { status, headers: { "cache-control": "no-store" } });

/** Shell scripts' loopback read of values T3 already cached; on a miss they fall back to `op`. */
const VaultScriptReadRouteLive = Layer.unwrap(
  Effect.gen(function* () {
    const vault = yield* OnePasswordVault.OnePasswordVault;
    return HttpRouter.add(
      "POST",
      VAULT_SCRIPT_READ_PATH,
      Effect.fn("McpHttpServer.vaultScriptRead")(function* (
        request: HttpServerRequest.HttpServerRequest,
      ) {
        if (
          request.headers.forwarded !== undefined ||
          request.headers["x-forwarded-host"] !== undefined ||
          request.headers["x-forwarded-proto"] !== undefined ||
          request.headers["x-forwarded-for"] !== undefined
        )
          return noStoreJson({ error: "forwarded_request" }, 403);
        const invocation = yield* McpInvocationContext.McpInvocationContext;
        if (invocation.thread === undefined || !invocation.capabilities.has("vault-script"))
          return noStoreJson({ error: "thread_credential_required" }, 403);
        const input = Option.getOrUndefined(
          decodeVaultScriptRead(yield* request.json.pipe(Effect.orElseSucceed(() => undefined))),
        );
        if (!input) return noStoreJson({ error: "invalid_request" }, 400);
        return yield* vault.scriptRead(input).pipe(
          Effect.match({
            onFailure: () => noStoreJson({ error: "vault_unavailable" }, 403),
            onSuccess: (result) => noStoreJson(result, 200),
          }),
        );
      }),
    );
  }),
);

const decodeModelComplete = Schema.decodeUnknownOption(
  Schema.Struct({
    projectId: ProjectId,
    prompt: Schema.String.check(Schema.isMaxLength(1_000_000)),
    instructions: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(1_000_000))),
  }),
);

const modelCompleteErrorStatus = (code: string) => {
  switch (code) {
    case "invalid_token":
      return 401;
    case "project_not_allowed":
      return 403;
    case "prompt_too_large":
      return 413;
    case "budget_exceeded":
      return 429;
    case "model_unavailable":
      return 502;
    default:
      return 400;
  }
};

/** Loopback completion endpoint for extensions granted the models permission. */
export const ModelCompleteRouteLive = Layer.unwrap(
  Effect.gen(function* () {
    const gateway = Option.getOrUndefined(yield* Effect.serviceOption(ExtensionModelGateway));
    return HttpRouter.add(
      "POST",
      MODEL_COMPLETE_PATH,
      Effect.fn("McpHttpServer.modelComplete")(function* (
        request: HttpServerRequest.HttpServerRequest,
      ) {
        if (
          request.headers.forwarded !== undefined ||
          request.headers["x-forwarded-host"] !== undefined ||
          request.headers["x-forwarded-proto"] !== undefined ||
          request.headers["x-forwarded-for"] !== undefined
        )
          return noStoreJson({ error: "forwarded_request" }, 403);
        if (!gateway) {
          return noStoreJson(
            {
              error: "model_gateway_unavailable",
              message: "The extension model gateway is unavailable.",
            },
            503,
          );
        }
        const token = parseBearerToken(request);
        if (token === null) {
          return noStoreJson(
            { error: "invalid_token", message: "A valid model token is required." },
            401,
          );
        }
        const input = Option.getOrUndefined(
          decodeModelComplete(yield* request.json.pipe(Effect.orElseSucceed(() => undefined))),
        );
        if (!input) {
          return noStoreJson(
            {
              error: "invalid_request",
              message: "Expected { projectId, prompt, instructions? }.",
            },
            400,
          );
        }
        return yield* gateway.complete(token, input).pipe(
          Effect.match({
            onFailure: (error) =>
              noStoreJson(
                { error: error.code, message: error.message },
                modelCompleteErrorStatus(error.code),
              ),
            onSuccess: (result) => noStoreJson(result, 200),
          }),
        );
      }),
    );
  }),
);

/** Loopback routes beside `/mcp`. The model route brings its own tokens, so it stays outside MCP auth. */
export const layerBetterT3McpRoutes = <Provided, E, R>(
  authMiddleware: Layer.Layer<Provided, E, R>,
) =>
  Layer.mergeAll(
    Layer.mergeAll(CodexResourceAdmissionRouteLive, VaultScriptReadRouteLive).pipe(
      Layer.provide(authMiddleware),
    ),
    ModelCompleteRouteLive,
  );
