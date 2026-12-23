import type { ProviderInstanceId, ServerSettings } from "@t3tools/contracts";
import type { ProviderUsageScan } from "@t3tools/provider-core/server/usage";
import * as Effect from "effect/Effect";

/** Usage clients offer to turn the legacy Keychain login on from this source. */
const KEYCHAIN_USAGE_OFF = {
  dir: "cursor-account",
  volumeId: "",
  files: null,
  message: "Cursor account usage is off on this environment.",
  action: "enableCursorKeychain",
} as const satisfies ProviderUsageScan;

/** An instance with its own key or token in the settings rules the legacy login out. */
export const betterT3KeychainSetting = (
  instances: ReadonlyArray<{ readonly instanceId: ProviderInstanceId }>,
  settings: ServerSettings,
) =>
  instances.some(({ instanceId }) =>
    settings.providerInstances[instanceId]?.environment?.some(
      ({ name }) => name === "CURSOR_API_KEY" || name === "CURSOR_AUTH_TOKEN",
    ),
  )
    ? {}
    : { keychainUsageEnabled: settings.cursorKeychainUsageEnabled };

/**
 * Usage of the legacy Keychain login, for an environment without any API key. That access belongs
 * to the explicitly allowed default instance, never an unrelated named account.
 */
export const betterT3KeychainUsage = Effect.fn("CursorUsageAccounts.keychainUsage")(
  function* (input: {
    readonly instances: ReadonlyArray<{
      readonly instanceId: ProviderInstanceId;
      readonly environment: NodeJS.ProcessEnv;
    }>;
    readonly platform: NodeJS.Platform;
    readonly hasUnreadableKey: boolean;
    /** Read when true, offered when false, ruled out when absent. */
    readonly keychainUsageEnabled?: boolean;
    readonly scan: Effect.Effect<ProviderUsageScan | null>;
  }) {
    const legacy = input.instances.find(({ instanceId }) => instanceId === "cursor")?.environment;
    if (
      input.keychainUsageEnabled === undefined ||
      input.platform !== "darwin" ||
      legacy === undefined ||
      input.hasUnreadableKey ||
      legacy.CURSOR_AUTH_TOKEN?.trim() ||
      legacy.CURSOR_API_KEY?.trim() ||
      legacy.AGENT_CLI_CREDENTIAL_STORE === "memory" ||
      legacy.AGENT_CLI_CREDENTIAL_STORE === "file"
    ) {
      return [];
    }
    if (!input.keychainUsageEnabled) return [KEYCHAIN_USAGE_OFF];
    const source = yield* input.scan;
    return source === null ? [] : [source];
  },
);
