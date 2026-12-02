import {
  type OnePasswordVaultError,
  type VaultMcpChangeInput,
  VaultMcpFailure,
  type VaultMcpSearchInput,
  type VaultMcpUseInput,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import * as OnePasswordVault from "../../../secrets/OnePasswordVault.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { VaultToolkit } from "./tools.ts";

const toFailure = (error: OnePasswordVaultError) =>
  new VaultMcpFailure({ code: error.reason, message: error.message });

const access = Effect.gen(function* () {
  const scope = yield* McpInvocationContext.requireThreadMcpCapability("vault");
  return { scope, vault: yield* OnePasswordVault.OnePasswordVault };
});

export const search = Effect.fn("VaultToolkit.search")(function* (input: VaultMcpSearchInput) {
  const { scope, vault } = yield* access;
  return yield* vault.agentSearch(scope, input).pipe(Effect.mapError(toFailure));
});

export const use = Effect.fn("VaultToolkit.use")(function* (input: VaultMcpUseInput) {
  const { scope, vault } = yield* access;
  return yield* vault.agentUse(scope, input).pipe(Effect.mapError(toFailure));
});

export const change = Effect.fn("VaultToolkit.change")(function* (input: VaultMcpChangeInput) {
  const { scope, vault } = yield* access;
  return yield* vault.agentChange(scope, input).pipe(Effect.mapError(toFailure));
});

export const layer = McpToolAccess.toLayer(VaultToolkit, {
  t3_vault_search: McpToolAccess.readsAsCaller(search),
  t3_vault_use: McpToolAccess.actsAsCaller(use),
  t3_vault_change: McpToolAccess.actsAsCaller(change),
});
