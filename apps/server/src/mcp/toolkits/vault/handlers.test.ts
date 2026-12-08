import { expect, it } from "@effect/vitest";
import {
  EnvironmentId,
  McpCapabilityUnavailableError,
  OnePasswordVaultError,
  ProviderInstanceId,
  ThreadId,
  VaultMcpFailure,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import * as OnePasswordVault from "../../../secrets/OnePasswordVault.ts";
import { advertisedJsonSchema } from "../../advertisedJsonSchema.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import { change, search, use } from "./handlers.ts";
import { VaultToolkit } from "./tools.ts";

const invocation = McpInvocationContext.McpInvocationContext.of({
  environmentId: EnvironmentId.make("environment-vault"),
  thread: {
    threadId: ThreadId.make("thread-vault"),
    providerSessionId: "provider-session-vault",
    providerInstanceId: ProviderInstanceId.make("codex"),
  },
  client: undefined,
  requestNamespace: "provider-session-vault",
  capabilities: new Set(["orchestration", "vault"]),
  issuedAt: 1,
});

const isVaultMcpFailure = Schema.is(VaultMcpFailure);
const isCapabilityUnavailable = Schema.is(McpCapabilityUnavailableError);

const callAll = Effect.all([
  search({ query: "github" }).pipe(Effect.flip),
  use({ action: "fill", items: [{ itemId: "item-1" }] }).pipe(Effect.flip),
  change({ action: "refresh", reason: "The user added a login." }).pipe(Effect.flip),
]);

it.effect("each tool calls the 1Password service once with the calling thread's scope", () => {
  const calls: Array<readonly [string, McpInvocationContext.McpInvocationScope, unknown]> = [];
  const vault = Layer.mock(OnePasswordVault.OnePasswordVault)({
    agentSearch: (scope, input) => {
      calls.push(["agentSearch", scope, input]);
      return Effect.succeed({ items: [], total: 0 });
    },
    agentUse: (scope, input) => {
      calls.push(["agentUse", scope, input]);
      return Effect.succeed({
        results: [
          { action: "otp", itemId: "item-1", code: "123456", expiresInSeconds: 20, itemTitle: "X" },
        ],
      });
    },
    agentChange: (scope, input) => {
      calls.push(["agentChange", scope, input]);
      return Effect.succeed({ status: "declined" });
    },
  });
  return Effect.gen(function* () {
    expect(yield* search({ query: "github" })).toEqual({ items: [], total: 0 });
    expect(yield* use({ action: "otp", items: [{ itemId: "item-1" }] })).toMatchObject({
      results: [{ code: "123456" }],
    });
    expect(yield* change({ action: "refresh", reason: "The user added a login." })).toEqual({
      status: "declined",
    });
    expect(calls).toEqual([
      ["agentSearch", invocation, { query: "github" }],
      ["agentUse", invocation, { action: "otp", items: [{ itemId: "item-1" }] }],
      ["agentChange", invocation, { action: "refresh", reason: "The user added a login." }],
    ]);
  }).pipe(
    Effect.provideService(McpInvocationContext.McpInvocationContext, invocation),
    Effect.provide(vault),
  );
});

it.effect("returns the service's failure reason and message as a VaultMcpFailure", () => {
  const errors = [
    new OnePasswordVaultError({ reason: "agent_access_disabled" }),
    new OnePasswordVaultError({ reason: "fill_rejected" }),
    new OnePasswordVaultError({ reason: "write_failed", detail: "1Password was locked." }),
  ] as const;
  const vault = Layer.mock(OnePasswordVault.OnePasswordVault)({
    agentSearch: () => Effect.fail(errors[0]),
    agentUse: () => Effect.fail(errors[1]),
    agentChange: () => Effect.fail(errors[2]),
  });
  return Effect.gen(function* () {
    const failures = (yield* callAll).map((failure) =>
      isVaultMcpFailure(failure) ? { code: failure.code, message: failure.message } : failure,
    );
    expect(failures).toEqual(
      errors.map((error) => ({ code: error.reason, message: error.message })),
    );
    expect(failures[2]).toMatchObject({
      message: "1Password did not save the change. 1Password was locked.",
    });
  }).pipe(
    Effect.provideService(McpInvocationContext.McpInvocationContext, invocation),
    Effect.provide(vault),
  );
});

it.effect("refuses a credential without the vault capability before reaching 1Password", () => {
  const vault = Layer.mock(OnePasswordVault.OnePasswordVault)({
    agentSearch: () => Effect.die("must not search"),
    agentUse: () => Effect.die("must not use"),
    agentChange: () => Effect.die("must not change"),
  });
  return Effect.gen(function* () {
    for (const failure of yield* callAll) {
      expect(isCapabilityUnavailable(failure)).toBe(true);
      expect(failure).toMatchObject({ capability: "vault" });
    }
  }).pipe(
    Effect.provideService(McpInvocationContext.McpInvocationContext, {
      ...invocation,
      capabilities: new Set(["orchestration"] as const),
    }),
    Effect.provide(vault),
  );
});

const propertyPaths = (schema: unknown, prefix = ""): ReadonlyArray<string> =>
  !Predicate.isObject(schema)
    ? []
    : Predicate.isObject(schema.items)
      ? propertyPaths(schema.items, `${prefix.slice(0, -1)}[].`)
      : Predicate.isObject(schema.properties)
        ? Object.entries(schema.properties).flatMap(([name, property]) => [
            `${prefix}${name}`,
            ...propertyPaths(property, `${prefix}${name}.`),
          ])
        : [];

// Arguments are persisted and shown to other agents, so none may hold a value from 1Password.
it("advertises no parameter that could carry a secret value", () => {
  const advertised = Object.fromEntries(
    Object.values(VaultToolkit.tools).map((tool) => [
      tool.name,
      propertyPaths(advertisedJsonSchema(tool)).toSorted(),
    ]),
  );
  expect(advertised).toEqual({
    t3_vault_search: ["limit", "query", "vault"],
    t3_vault_use: ["action", "items", "items[].fieldId", "items[].itemId", "locator", "tabId"],
    t3_vault_change: [
      "action",
      "category",
      "clientRequestId",
      "generatePassword",
      "generatePassword.digits",
      "generatePassword.length",
      "generatePassword.letters",
      "generatePassword.symbols",
      "itemId",
      "reason",
      "secretFile",
      "tags",
      "timeoutMs",
      "title",
      "url",
      "username",
      "vault",
    ],
  });
});
