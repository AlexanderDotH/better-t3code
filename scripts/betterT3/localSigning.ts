import type { SignOptions } from "@electron/osx-sign";

import { loadRepoEnv } from "../lib/public-config.ts";

/** Seal local app bundles too; a configured certificate preserves their privacy-grant identity. */
export function betterT3SigningOptions(options: SignOptions): SignOptions {
  if (options.identity !== "-") return options;
  return {
    ...options,
    identity: loadRepoEnv().T3CODE_DESKTOP_LOCAL_SIGNING_IDENTITY?.trim() || "-",
    identityValidation: false,
    preAutoEntitlements: false,
    preEmbedProvisioningProfile: false,
    optionsForFile: (filePath, context) => ({
      ...options.optionsForFile?.(filePath, context),
      hardenedRuntime: false,
      timestamp: "none",
    }),
  };
}
