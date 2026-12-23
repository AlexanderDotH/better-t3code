import type { SourceControlProviderAuth } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import type { SourceControlCliDiscoverySpec } from "../server/discovery.ts";

/** Asks for the current host and for every host at once, and joins the two answers. */
export const betterT3ProbeAuth = <E, R>(
  spec: Pick<SourceControlCliDiscoverySpec, "authArgs" | "allHostsAuthArgs">,
  runAuth: (args: ReadonlyArray<string>) => Effect.Effect<SourceControlProviderAuth, E, R>,
): Effect.Effect<SourceControlProviderAuth, E, R> =>
  Effect.all(
    [
      runAuth(spec.authArgs),
      spec.allHostsAuthArgs === undefined ? Effect.undefined : runAuth(spec.allHostsAuthArgs),
    ],
    { concurrency: "unbounded" },
  ).pipe(
    Effect.map(([first, allHosts]) => {
      if (allHosts?.status !== "authenticated") return first;
      return first.status === "authenticated"
        ? { ...allHosts, account: first.account, host: first.host }
        : allHosts;
    }),
  );
