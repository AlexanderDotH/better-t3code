import type { UsageSummary } from "@t3tools/contracts";

/**
 * Environments whose Cursor login only the off setting keeps unread. None once any of them reads
 * a Cursor account, which already reports that account's history from every machine.
 */
export function cursorKeychainOfferEnvironments<
  E extends { readonly summary: UsageSummary | null },
>(environments: readonly E[]): readonly E[] {
  const sources = environments.flatMap((environment) => environment.summary?.sources ?? []);
  if (
    sources.some(
      ({ fingerprint }) => fingerprint.provider === "cursor" && fingerprint.hostId === "cursor.com",
    )
  ) {
    return [];
  }
  return environments.filter((environment) =>
    environment.summary?.sources.some((source) => source.action === "enableCursorKeychain"),
  );
}
