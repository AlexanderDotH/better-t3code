// @effect-diagnostics nodeBuiltinImport:off - Claude Code names its Keychain item with a plain SHA-256.
import * as NodeCrypto from "node:crypto";

import { spawnAndCollect } from "@t3tools/provider-core/server/snapshotProbe";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import { ChildProcess } from "effect/process";

/** Where one Claude instance keeps its sign-in. */
export interface ClaudeLogin {
  readonly configDir: string;
  /** `CLAUDE_CONFIG_DIR` exactly as Claude Code receives it, which names its Keychain item. */
  readonly keychainConfigDir: string | undefined;
  readonly userName: string | undefined;
}

const claudeKeychainService = (keychainConfigDir: string | undefined) =>
  keychainConfigDir
    ? `Claude Code-credentials-${NodeCrypto.createHash("sha256")
        .update(keychainConfigDir.normalize("NFC"))
        .digest("hex")
        .slice(0, 8)}`
    : "Claude Code-credentials";

/**
 * The text of the login's Keychain item, undefined when there is none to read.
 *
 * Claude Code writes and reads this item through `security`, so macOS trusts that tool with it.
 * Any other reader would open a Keychain prompt.
 */
export const readBetterT3ClaudeKeychain = Effect.fn("claudeResetCredits.readKeychainCredentials")(
  function* (login: ClaudeLogin) {
    if ((yield* HostProcess.Platform) !== "darwin") return undefined;
    const result = yield* spawnAndCollect(
      "/usr/bin/security",
      ChildProcess.make("/usr/bin/security", [
        "find-generic-password",
        ...(login.userName ? ["-a", login.userName] : []),
        "-w",
        "-s",
        claudeKeychainService(login.keychainConfigDir),
      ]),
      { maxStdoutBytes: 1024 * 1024 },
    );
    return result.code === 0 ? result.stdout.trim() : undefined;
  },
  Effect.timeout("5 seconds"),
  Effect.orElseSucceed(() => undefined),
);
