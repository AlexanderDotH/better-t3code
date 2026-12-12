import type { ExtensionPackage } from "@t3tools/contracts";

const normalize = (text: string) => text.normalize("NFKC").toLowerCase().trim();

export function extensionSearchScore(item: ExtensionPackage, query: string): number {
  const needle = normalize(query);
  if (!needle) return 1;
  const { git } = item;
  const names = [item.name, item.manifest.title, git?.title ?? ""].map(normalize);
  if (names.includes(needle)) return 10000;
  const metadata = normalize(
    [
      item.description,
      item.publisher,
      git?.publisher,
      git?.description,
      git?.category,
      git?.label,
      git?.url ?? item.source,
      ...(git?.tags ?? []),
    ].join(" "),
  );
  let score = 0;
  for (const term of needle.split(/\s+/u)) {
    if (names.some((name) => name.startsWith(term))) score += 8;
    else if (names.some((name) => name.includes(term))) score += 4;
    else if (metadata.includes(term)) score++;
    else return 0;
  }
  return score;
}
