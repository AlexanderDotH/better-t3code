// @effect-diagnostics nodeBuiltinImport:off
import * as NodePath from "node:path";

import * as Predicate from "effect/Predicate";

interface ManifestFile {
  readonly path: string;
  readonly content: string;
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

const MANIFEST_FILENAMES = new Set(["package.json", "cargo.toml", "go.mod", "pyproject.toml"]);

export function isManifestPath(path: string): boolean {
  return MANIFEST_FILENAMES.has(NodePath.posix.basename(path).toLowerCase());
}

/** The name a manifest declares for its package or module, when it declares one. */
export function manifestPackageName(file: ManifestFile): string | undefined {
  const filename = NodePath.posix.basename(file.path).toLowerCase();
  if (filename === "package.json") {
    try {
      const parsed: unknown = JSON.parse(file.content);
      if (!Predicate.isObject(parsed)) return undefined;
      const name = Reflect.get(parsed, "name");
      return typeof name === "string" && name.trim().length > 0 ? name.trim() : undefined;
    } catch {
      return undefined;
    }
  }
  if (filename === "go.mod") return /^\s*module\s+(\S+)/mu.exec(file.content)?.[1];
  if (filename === "cargo.toml" || filename === "pyproject.toml") {
    const section = /^\[(?:package|project|tool\.poetry)\]([\s\S]*?)(?=^\[|(?![\s\S]))/mu.exec(
      file.content,
    )?.[1];
    return section === undefined
      ? undefined
      : /^\s*name\s*=\s*["']([^"']+)["']/mu.exec(section)?.[1];
  }
  return undefined;
}

function recordDependencyNames(value: unknown, names: Set<string>): void {
  if (!Predicate.isObject(value)) return;
  for (const [name, version] of Object.entries(value)) {
    if (name.trim().length > 0 && typeof version === "string") names.add(name.trim());
  }
}

export function extractManifestDependencies(file: ManifestFile): readonly string[] {
  const filename = NodePath.posix.basename(file.path).toLowerCase();
  const names = new Set<string>();
  if (filename === "package.json") {
    try {
      const parsed: unknown = JSON.parse(file.content);
      if (Predicate.isObject(parsed)) {
        for (const field of [
          "dependencies",
          "devDependencies",
          "peerDependencies",
          "optionalDependencies",
        ]) {
          recordDependencyNames(Reflect.get(parsed, field), names);
        }
      }
    } catch {
      return [];
    }
  } else if (filename === "cargo.toml") {
    const dependencies =
      file.content.match(/\[(?:dev-|build-)?dependencies(?:\.[^\]]+)?\]([\s\S]*?)(?=\n\[|$)/giu) ??
      [];
    for (const section of dependencies) {
      for (const match of section.matchAll(/^\s*([A-Za-z0-9_-]+)\s*=/gmu)) names.add(match[1]!);
    }
  } else if (filename === "go.mod") {
    for (const match of file.content.matchAll(/^\s*([\w.-]+\.[^\s]+)\s+v\S+/gmu))
      names.add(match[1]!);
  } else if (filename === "requirements.txt") {
    for (const line of file.content.split(/\r?\n/u)) {
      const match = /^\s*([A-Za-z0-9_.-]+)/u.exec(line);
      if (match && !line.trimStart().startsWith("#")) names.add(match[1]!);
    }
  } else if (filename === "pom.xml") {
    for (const match of file.content.matchAll(/<artifactId>\s*([^<\s]+)\s*<\/artifactId>/gu)) {
      names.add(match[1]!);
    }
  } else if (filename.startsWith("build.gradle")) {
    for (const match of file.content.matchAll(/["']([\w.-]+:[\w.-]+):[^"']+["']/gu)) {
      names.add(match[1]!);
    }
  } else if (filename === "pyproject.toml") {
    for (const match of file.content.matchAll(/["']([A-Za-z0-9_.-]+)(?:[<>=!~ ]|["'])/gu)) {
      names.add(match[1]!);
    }
  }
  return [...names].sort(compareText);
}
