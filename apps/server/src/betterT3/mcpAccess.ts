import { resolveBetterT3FeatureFlag } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { HttpServerRequest, HttpServerResponse } from "effect/http";

import { parseBearerToken } from "../auth/EnvironmentAuth.ts";
import type * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import type * as McpSessionRegistry from "../mcp/McpSessionRegistry.ts";
import type * as ServerSettings from "../serverSettings.ts";
import { VAULT_SCRIPT_READ_PATH } from "./mcpCredentials.ts";

const isVaultScriptRead = (request: HttpServerRequest.HttpServerRequest) =>
  request.method === "POST" &&
  Option.exists(HttpServerRequest.toURL(request), (url) => url.pathname === VAULT_SCRIPT_READ_PATH);

type Admission = McpInvocationContext.McpInvocationScope | HttpServerResponse.HttpServerResponse;

interface McpAccess<E, R> {
  readonly registry: McpSessionRegistry.McpSessionRegistry["Service"];
  readonly serverSettings: ServerSettings.ServerSettingsService["Service"];
  readonly unauthorized: (input: {
    readonly request: HttpServerRequest.HttpServerRequest;
    readonly presentedToken: boolean;
    readonly offerOAuth: boolean;
  }) => HttpServerResponse.HttpServerResponse;
  readonly authenticateRequest: (
    request: HttpServerRequest.HttpServerRequest,
  ) => Effect.Effect<Admission, E, R>;
}

const authenticateVaultScript = Effect.fn("McpHttpServer.authenticateRequest")(function* (
  request: HttpServerRequest.HttpServerRequest,
  { registry, unauthorized }: Pick<McpAccess<never, never>, "registry" | "unauthorized">,
) {
  const token = parseBearerToken(request) ?? "";
  const invocation = yield* registry.resolve(token, "vault-script");
  if (invocation) return invocation;
  const scheme = request.headers.authorization?.split(" ", 1)[0]?.toLowerCase();
  yield* Effect.logWarning("rejected MCP request with an unusable credential", {
    reason:
      scheme === undefined
        ? "missing_authorization_header"
        : scheme !== "bearer"
          ? "unsupported_scheme"
          : token.length === 0
            ? "missing_bearer_token"
            : "unknown_or_expired_token",
  });
  return unauthorized({ request, presentedToken: token.length > 0, offerOAuth: false });
});

/** Capabilities whose Better T3 switch is off are withheld, so their tools are neither listed nor run. */
const withFeatureFlags = (
  invocation: McpInvocationContext.McpInvocationScope,
  serverSettings: ServerSettings.ServerSettingsService["Service"],
) =>
  serverSettings.getSettings.pipe(
    Effect.map(({ betterT3Environment }) => ({
      generalSubagentsEnabled: resolveBetterT3FeatureFlag(
        betterT3Environment,
        "agent.generalSubagents",
      ),
      projectCoordinationEnabled: resolveBetterT3FeatureFlag(
        betterT3Environment,
        "agent.projectCoordination",
      ),
      projectKnowledgeEnabled: resolveBetterT3FeatureFlag(betterT3Environment, "knowledge.graph"),
    })),
    Effect.orElseSucceed(() => ({
      generalSubagentsEnabled: false,
      projectCoordinationEnabled: false,
      projectKnowledgeEnabled: false,
    })),
    Effect.map((features) => ({
      ...invocation,
      ...features,
      capabilities:
        features.generalSubagentsEnabled || features.projectCoordinationEnabled
          ? invocation.capabilities
          : new Set(
              [...invocation.capabilities].filter((capability) => capability !== "coordination"),
            ),
    })),
  );

/**
 * A vault script's token opens the vault read route and nothing else, so it never becomes an MCP
 * caller. Untraced: both ways of authenticating bring their own span.
 */
export const admitMcpRequest = Effect.fnUntraced(function* <E, R>(
  request: HttpServerRequest.HttpServerRequest,
  access: McpAccess<E, R>,
) {
  if (isVaultScriptRead(request)) return yield* authenticateVaultScript(request, access);
  const admitted = yield* access.authenticateRequest(request);
  return HttpServerResponse.isHttpServerResponse(admitted)
    ? admitted
    : yield* withFeatureFlags(admitted, access.serverSettings);
});
