import type { SourceControlProviderAuth } from "@t3tools/contracts";
import { providerAuth } from "@t3tools/source-control-core/server/discovery";

import { parseGitLabAuthStatusHosts } from "../server/gitLabAuthStatus.ts";

/** A signed-in answer that also names every login of glab and the hosts whose login failed. */
export function betterT3SignedInAuth(
  output: string,
  login: { readonly account: string; readonly host: string | undefined },
): SourceControlProviderAuth {
  const hosts = parseGitLabAuthStatusHosts(output);
  const signedIn = hosts.flatMap((entry) =>
    entry.account === null
      ? []
      : [{ host: entry.host, account: entry.account, active: true, authenticated: true }],
  );
  const failedHosts = hosts.flatMap((entry) => (entry.account === null ? [entry.host] : []));

  return {
    ...providerAuth({
      status: "authenticated",
      ...login,
      detail:
        failedHosts.length === 0
          ? undefined
          : `glab could not verify its login for ${failedHosts.join(", ")}.`,
    }),
    ...(signedIn.length === 0 ? {} : { accounts: signedIn }),
  };
}
