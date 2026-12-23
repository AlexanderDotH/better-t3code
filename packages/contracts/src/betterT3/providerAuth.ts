import * as Schema from "effect/Schema";
import { IsoDateTime, PositiveInt, TrimmedNonEmptyString } from "../baseSchemas.ts";
import { ProviderInstanceId } from "../providerInstance.ts";
import { ServerProviderAuth } from "../server.ts";
import { ProviderAuthFlow } from "./serverProvider.ts";

export const ProviderAuthFailureCode = Schema.Literals([
  "provider-not-found",
  "auth-unsupported",
  "flow-unsupported",
  "auth-in-progress",
  "authorization-declined",
  "challenge-expired",
  "broker-unavailable",
  "broker-failed",
  "credential-invalid",
  "credential-storage-failed",
  "credential-removal-failed",
  "disconnect-conflict",
  "unknown",
]);
export type ProviderAuthFailureCode = typeof ProviderAuthFailureCode.Type;

export const ProviderAuthFailure = Schema.Struct({
  code: ProviderAuthFailureCode,
  reason: TrimmedNonEmptyString,
  retryable: Schema.Boolean,
});
export type ProviderAuthFailure = typeof ProviderAuthFailure.Type;

export const ProviderAuthConnectInput = Schema.Struct({
  instanceId: ProviderInstanceId,
  flow: ProviderAuthFlow,
});
export type ProviderAuthConnectInput = typeof ProviderAuthConnectInput.Type;

export const ProviderAuthConnectEvent = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("starting"),
    flow: ProviderAuthFlow,
  }),
  Schema.Struct({
    type: Schema.Literal("browserChallenge"),
    authorizationUrl: TrimmedNonEmptyString,
    expiresAt: Schema.optional(IsoDateTime),
  }),
  Schema.Struct({
    type: Schema.Literal("deviceCodeChallenge"),
    verificationUrl: TrimmedNonEmptyString,
    userCode: TrimmedNonEmptyString,
    expiresAt: IsoDateTime,
    pollIntervalSeconds: PositiveInt,
  }),
  Schema.Struct({
    type: Schema.Literal("connected"),
    auth: ServerProviderAuth,
  }),
  Schema.Struct({
    type: Schema.Literal("failed"),
    failure: ProviderAuthFailure,
  }),
  Schema.Struct({
    type: Schema.Literal("cancelled"),
    reason: Schema.optional(TrimmedNonEmptyString),
  }),
]);
export type ProviderAuthConnectEvent = typeof ProviderAuthConnectEvent.Type;

export const ProviderAuthDisconnectInput = Schema.Struct({
  instanceId: ProviderInstanceId,
});
export type ProviderAuthDisconnectInput = typeof ProviderAuthDisconnectInput.Type;

export const ProviderAuthSetCredentialInput = Schema.Struct({
  instanceId: ProviderInstanceId,
  credential: TrimmedNonEmptyString,
});
export type ProviderAuthSetCredentialInput = typeof ProviderAuthSetCredentialInput.Type;

export const ProviderAuthSetCredentialResult = Schema.Struct({
  instanceId: ProviderInstanceId,
  auth: ServerProviderAuth,
});
export type ProviderAuthSetCredentialResult = typeof ProviderAuthSetCredentialResult.Type;

export const ProviderAuthDisconnectResult = Schema.Struct({
  instanceId: ProviderInstanceId,
  auth: ServerProviderAuth,
});
export type ProviderAuthDisconnectResult = typeof ProviderAuthDisconnectResult.Type;

export class ProviderAuthOperationError extends Schema.TaggedError<ProviderAuthOperationError>()(
  "ProviderAuthOperationError",
  {
    instanceId: ProviderInstanceId,
    operation: Schema.Literals(["connect", "set-credential", "disconnect"]),
    code: ProviderAuthFailureCode,
    reason: TrimmedNonEmptyString,
    retryable: Schema.Boolean,
  },
) {
  override get message(): string {
    return `Provider auth ${this.operation} failed for ${this.instanceId}: ${this.reason}`;
  }
}
