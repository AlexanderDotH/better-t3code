import { extensionSearchScore } from "@t3tools/shared/extensionSearch";
import { compareSemverVersions } from "@t3tools/shared/semver";
import type { ExtensionPackage, ExtensionsCommand } from "@t3tools/contracts";

export interface ExtensionFilters {
  query?: string;
  source?: string;
  category?: string;
  tag?: string;
  status?: "all" | "installed" | "available" | "updates";
  sort?: "relevance" | "name" | "updates";
}

const identity = (item: ExtensionPackage) => JSON.stringify([item.source, item.name]);
const title = (item: ExtensionPackage) => item.git?.title ?? item.manifest.title;

export function filterExtensionCatalog(
  packages: readonly ExtensionPackage[],
  installed: readonly ExtensionPackage[],
  filters: ExtensionFilters,
): ExtensionPackage[] {
  const current = new Map(installed.map((pkg) => [identity(pkg), pkg]));
  const latest = new Map<string, ExtensionPackage>();
  for (const row of packages) {
    const key = identity(row);
    const other = latest.get(key);
    if (!other || compareSemverVersions(row.version, other.version) > 0) latest.set(key, row);
  }
  const rows: Array<{ item: ExtensionPackage; score: number }> = [];
  for (const [key, pkg] of latest) {
    const git = pkg.git;
    if (filters.source && filters.source !== "all" && filters.source !== pkg.source) continue;
    if (filters.category && filters.category !== "all" && filters.category !== git?.category)
      continue;
    if (filters.tag && filters.tag !== "all" && !git?.tags.includes(filters.tag)) continue;
    const local = current.get(key);
    const update =
      local && compareSemverVersions(pkg.version, local.version) > 0 ? pkg.version : local?.update;
    if (
      (filters.status === "updates" && !update) ||
      (filters.status === "installed" && !local) ||
      (filters.status === "available" && local)
    )
      continue;
    const score = extensionSearchScore(pkg, filters.query ?? "");
    if (score) rows.push({ item: update ? { ...pkg, update } : pkg, score });
  }
  return rows
    .sort((a, b) => {
      if (filters.sort === "updates" && !!a.item.update !== !!b.item.update)
        return a.item.update ? -1 : 1;
      if (!filters.sort || filters.sort === "relevance") return b.score - a.score;
      return (
        title(a.item).localeCompare(title(b.item)) || a.item.source.localeCompare(b.item.source)
      );
    })
    .map((row) => row.item);
}

export function extensionInstallInput(
  pkg: ExtensionPackage,
  previous?: ExtensionPackage,
): ExtensionsCommand {
  return {
    op: "install",
    name: pkg.name,
    source: pkg.source,
    version: pkg.version,
    ...(pkg.git ? { commit: pkg.git.commit, digest: pkg.digest } : {}),
    ...(previous && previous.source !== pkg.source ? { replaceSource: previous.source } : {}),
  };
}
