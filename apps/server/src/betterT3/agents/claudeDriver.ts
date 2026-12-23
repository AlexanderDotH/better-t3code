import { ProviderDriverKind, type ProviderInstanceId } from "@t3tools/contracts";
import {
  makeInstanceHistorySyncSource,
  makeSupportedProviderHistorySync,
} from "@t3tools/provider-core/server/ProviderHistorySync";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";

import type { ClaudeLogin } from "./claudeKeychain.ts";
import type { ClaudeCapabilitiesProbe } from "../../provider/ClaudeProvider.ts";
import {
  enrichClaudeGatewayCatalogAliases,
  loadClaudeGatewayCatalog,
  resolveClaudeGatewayModelProfile,
} from "../../provider/Drivers/ClaudeGatewayCatalog.ts";
import {
  makeClaudeHistorySyncAdapter,
  makeClaudeHomeSessionStore,
} from "../../provider/history/ClaudeHistorySync.ts";

const DRIVER_KIND = ProviderDriverKind.make("claudeAgent");

export const betterT3ClaudeLogin = (input: {
  readonly configDir: string;
  readonly homePath: string;
  readonly environment: NodeJS.ProcessEnv;
}): ClaudeLogin => ({
  configDir: input.configDir,
  keychainConfigDir: input.homePath.trim()
    ? input.configDir
    : input.environment.CLAUDE_CONFIG_DIR || undefined,
  userName: input.environment.USER?.trim() || undefined,
});

/** The models of the gateway this instance talks to, or none without a gateway. */
export const makeBetterT3ClaudeGateway = Effect.fn("makeBetterT3ClaudeGateway")(function* (
  environment: NodeJS.ProcessEnv,
) {
  const catalog = yield* loadClaudeGatewayCatalog({
    environment,
    homePath: yield* HostProcess.HomeDirectory,
  });
  // Discovered model values become aliases once a capability probe has run.
  let current = catalog;
  return {
    resolveProfile: (model: string) => resolveClaudeGatewayModelProfile(current, model),
    withCatalog: (capabilities: ClaudeCapabilitiesProbe): ClaudeCapabilitiesProbe => {
      current = enrichClaudeGatewayCatalogAliases(catalog, capabilities.discoveredModels ?? []);
      return { ...capabilities, gatewayCatalog: current };
    },
  };
});

export const betterT3ClaudeHistorySync = Effect.fn("betterT3ClaudeHistorySync")(function* (input: {
  readonly instanceId: ProviderInstanceId;
  readonly displayName: string | undefined;
  readonly continuationKey: string;
  readonly configDir: string;
}) {
  const source = makeInstanceHistorySyncSource({
    driverKind: DRIVER_KIND,
    instanceId: input.instanceId,
    continuationKey: input.continuationKey,
    displayName: input.displayName ?? "Claude",
    capabilities: { search: true, archived: false, resume: true, activity: false },
  });
  return makeSupportedProviderHistorySync({
    source,
    adapter: makeClaudeHistorySyncAdapter({
      sourceId: source.sourceId,
      sessionStore: yield* makeClaudeHomeSessionStore(input.configDir),
    }),
  });
});
