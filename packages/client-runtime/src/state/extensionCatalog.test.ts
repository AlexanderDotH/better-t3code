import { expect, it } from "vite-plus/test";
import type { ExtensionPackage } from "@t3tools/contracts";
import { extensionInstallInput, filterExtensionCatalog } from "./extensionCatalog.ts";

const release = (source: string, version: string): ExtensionPackage => ({
  name: "@team/board",
  version,
  source: "git:" + source,
  digest: source + version,
  publisher: "Author",
  description: "Cards",
  history: [version],
  manifest: {
    apiVersion: 1,
    entry: "index.js",
    title: "Board",
    permissions: [],
    contributes: [],
    actions: [],
  },
  git: {
    title: "Sprint board",
    label: source,
    url: "https://example.com/" + source,
    commit: "abcdef",
    path: "board/extension.json",
    tags: ["release", "jira"],
    category: "Planning",
    publisher: "Designers",
    description: "Local tickets",
  },
});

it("keeps repository variants apart and pins the reviewed release when switching", () => {
  const a = release("Internal", "1.0.0");
  const next = release("Internal", "1.12.0");
  const b = release("Partners", "3.0.0");
  const all = [b, a, next, release("Internal", "1.9.0")];
  const result = filterExtensionCatalog(all, [a], { sort: "updates" });
  expect(result).toEqual([{ ...next, update: next.version }, b]);
  expect(
    filterExtensionCatalog(all, [a], {
      query: "designers internaL tickets",
      category: "Planning",
      tag: "jira",
      status: "updates",
      source: a.source,
    }),
  ).toEqual([result[0]]);
  expect(
    filterExtensionCatalog(all, [a], {
      query: "jira",
      category: "Planning",
      tag: "release",
      status: "available",
    }),
  ).toEqual([b]);
  expect(
    filterExtensionCatalog(all, [a], { query: "board", source: b.source, status: "installed" }),
  ).toEqual([]);
  expect(extensionInstallInput(b, a)).toEqual({
    op: "install",
    name: b.name,
    source: b.source,
    version: b.version,
    commit: b.git!.commit,
    digest: b.digest,
    replaceSource: a.source,
  });
  expect(extensionInstallInput(next, a)).not.toHaveProperty("replaceSource");
});
