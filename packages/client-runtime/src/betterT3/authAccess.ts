import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SubscriptionRef from "effect/SubscriptionRef";
import type * as HttpClient from "effect/http/HttpClient";
import { AsyncResult, Atom } from "effect/reactivity";
import {
  AuthAccessWriteScope,
  type AuthApproveConnectDeviceInput,
  type AuthCreatePairingCredentialInput,
  type AuthRevokeClientSessionInput,
  type AuthRevokeConnectDeviceInput,
  type AuthRevokePairingLinkInput,
  EnvironmentAuthorizationError,
  type EnvironmentId,
  authScopeRequiredResponse,
  sessionGrantsScope,
} from "@t3tools/contracts";
import * as RemoteEnvironmentAuthorization from "../authorization/service.ts";
import type { EnvironmentRegistry } from "../connection/registry.ts";
import * as EnvironmentSupervisor from "../connection/supervisor.ts";
import * as ManagedRelay from "../relay/managedRelay.ts";
import { executeAuthenticatedEnvironmentHttpRequest } from "../state/environmentHttpAuth.ts";
import { createEnvironmentCommand } from "../state/runtime.ts";
import { createEnvironmentSessionAtoms, fetchEnvironmentSessionState } from "../state/session.ts";

const ACCESS_REQUEST_TIMEOUT_MS = 8_000;

const accessRequestContext = Effect.fn("clientRuntime.state.authAccessContext")(function* () {
  const supervisor = yield* EnvironmentSupervisor.EnvironmentSupervisor;
  const prepared = yield* SubscriptionRef.get(supervisor.prepared);
  const denied = new EnvironmentAuthorizationError({
    ...authScopeRequiredResponse(AuthAccessWriteScope),
    message: "This connection cannot manage access.",
  });
  if (Option.isNone(prepared)) return yield* denied;
  const signer = yield* Effect.serviceOption(ManagedRelay.ManagedRelayDpopSigner);
  const remoteAuthorization = yield* Effect.serviceOption(
    RemoteEnvironmentAuthorization.RemoteEnvironmentAuthorization,
  );
  const context = { prepared: prepared.value, signer, remoteAuthorization };
  const session = yield* fetchEnvironmentSessionState(context);
  if (!sessionGrantsScope(session, AuthAccessWriteScope)) return yield* denied;
  return { ...context, session };
});

/** Access HTTP endpoints share the same environment authorization as RPC commands. */
export function createAuthAccessCommands<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | HttpClient.HttpClient | R, E>,
) {
  const sessions = createEnvironmentSessionAtoms(runtime);
  const permissionAtom = Atom.family((environmentId: EnvironmentId | null) =>
    Atom.make((get) => {
      if (environmentId === null) return false;
      const result = get(sessions.sessionStateAtom(environmentId));
      const session = AsyncResult.getOrElse(result, () => null);
      return (
        result._tag !== "Failure" &&
        session !== null &&
        sessionGrantsScope(session, AuthAccessWriteScope)
      );
    }),
  );
  const command = <Input, A, Error>(
    label: string,
    execute: (
      input: Input,
      context: Effect.Success<ReturnType<typeof accessRequestContext>>,
    ) => Effect.Effect<A, Error, HttpClient.HttpClient>,
  ) => ({
    ...createEnvironmentCommand(runtime, {
      label,
      execute: Effect.fn(label)(function* (input: Input) {
        const context = yield* accessRequestContext();
        return yield* execute(input, context);
      }),
    }),
    permissionAtom,
  });
  const revokeOthers = (
    _input: null,
    context: Effect.Success<ReturnType<typeof accessRequestContext>>,
  ) =>
    executeAuthenticatedEnvironmentHttpRequest({
      ...context,
      group: "auth",
      method: "POST",
      url: (urls) => urls.revokeOtherClients(),
      timeoutMs: ACCESS_REQUEST_TIMEOUT_MS,
      request: ({ client, headers }) => client.revokeOtherClients({ headers }),
    });
  return {
    createPairing: command(
      "environment-data:auth:create-pairing",
      (input: AuthCreatePairingCredentialInput, context) =>
        Effect.gen(function* () {
          const missing = input.scopes?.find(
            (scope) => !sessionGrantsScope(context.session, scope),
          );
          if (missing !== undefined) {
            return yield* new EnvironmentAuthorizationError({
              ...authScopeRequiredResponse(missing),
              message: "This session cannot grant the selected permissions.",
            });
          }
          return yield* executeAuthenticatedEnvironmentHttpRequest({
            ...context,
            group: "auth",
            method: "POST",
            url: (urls) => urls.pairingCredential(),
            timeoutMs: ACCESS_REQUEST_TIMEOUT_MS,
            request: ({ client, headers }) => client.pairingCredential({ headers, payload: input }),
          });
        }),
    ),
    revokePairing: command(
      "environment-data:auth:revoke-pairing",
      (input: AuthRevokePairingLinkInput, context) =>
        executeAuthenticatedEnvironmentHttpRequest({
          ...context,
          group: "auth",
          method: "POST",
          url: (urls) => urls.revokePairingLink(),
          timeoutMs: ACCESS_REQUEST_TIMEOUT_MS,
          request: ({ client, headers }) => client.revokePairingLink({ headers, payload: input }),
        }),
    ),
    revokeClient: command(
      "environment-data:auth:revoke-client",
      (input: AuthRevokeClientSessionInput, context) =>
        executeAuthenticatedEnvironmentHttpRequest({
          ...context,
          group: "auth",
          method: "POST",
          url: (urls) => urls.revokeClient(),
          timeoutMs: ACCESS_REQUEST_TIMEOUT_MS,
          request: ({ client, headers }) => client.revokeClient({ headers, payload: input }),
        }),
    ),
    revokeOthers: command("environment-data:auth:revoke-others", revokeOthers),
    revokeOtherClients: command(
      "environment-data:server:auth-revoke-other-clients",
      (input: null, context) =>
        revokeOthers(input, context).pipe(Effect.map((result) => result.revokedCount)),
    ),
    approveConnectDevice: command(
      "environment-data:server:auth-approve-connect-device",
      (input: AuthApproveConnectDeviceInput, context) =>
        executeAuthenticatedEnvironmentHttpRequest({
          ...context,
          group: "auth",
          method: "POST",
          url: (urls) => urls.approveConnectDevice(),
          timeoutMs: ACCESS_REQUEST_TIMEOUT_MS,
          request: ({ client, headers }) =>
            client.approveConnectDevice({ headers, payload: input }),
        }),
    ),
    revokeConnectDevice: command(
      "environment-data:server:auth-revoke-connect-device",
      (input: AuthRevokeConnectDeviceInput, context) =>
        executeAuthenticatedEnvironmentHttpRequest({
          ...context,
          group: "auth",
          method: "POST",
          url: (urls) => urls.revokeConnectDevice(),
          timeoutMs: ACCESS_REQUEST_TIMEOUT_MS,
          request: ({ client, headers }) => client.revokeConnectDevice({ headers, payload: input }),
        }),
    ),
  };
}

/** Upstream's access commands under their own names, with the permission check in front. */
export function betterT3AuthCommands<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | HttpClient.HttpClient | R, E>,
) {
  const access = createAuthAccessCommands(runtime);
  return {
    createPairingCredential: access.createPairing,
    revokePairingLink: access.revokePairing,
    revokeClient: access.revokeClient,
    revokeOtherClients: access.revokeOtherClients,
    approveConnectDevice: access.approveConnectDevice,
    revokeConnectDevice: access.revokeConnectDevice,
  };
}
