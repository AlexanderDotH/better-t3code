// @effect-diagnostics nodeBuiltinImport:off -- Both inventory workers use the server's POSIX glob matcher.
import * as NodePath from "node:path";

import type { ProjectIndexSettings } from "@t3tools/contracts";

export type ProjectIndexPathSettings = Pick<
  ProjectIndexSettings,
  "excludedPaths" | "excludedFileTypes" | "includeHistory"
>;

const relative = (value: string) =>
  value
    .trim()
    .replaceAll("\\", "/")
    .replace(/^(?:\.\/|\/)+|\/+$/gu, "");

export function isExcludedProjectPath(path: string, settings: ProjectIndexPathSettings): boolean {
  const name = relative(path);
  const lower = name.toLowerCase();
  for (const type of settings.excludedFileTypes ?? []) {
    const suffix = type
      .trim()
      .toLowerCase()
      .replace(/^\*?\./u, "");
    if (suffix && (suffix === "*" || lower.endsWith("." + suffix))) return true;
  }
  for (const raw of settings.excludedPaths ?? []) {
    const pattern = relative(raw);
    if (!pattern) continue;
    if (name === pattern || name.startsWith(pattern + "/")) return true;
    if (/[?*[{]/u.test(pattern)) {
      if (
        NodePath.posix.matchesGlob(name, pattern) ||
        NodePath.posix.matchesGlob(name, pattern + "/**")
      )
        return true;
    } else if (!pattern.includes("/") && name.split("/").includes(pattern)) return true;
  }
  return false;
}
