import { readGit } from "./gitIgnore.ts";
import { redactKnowledgeGraphEvidenceExcerpt } from "../../knowledge-graph/extraction/KnowledgeGraphSecretRedaction.ts";

interface Commit {
  sha: string;
  summary: string;
  files: string[];
}

const MAX_HISTORY = 128;
const MAX_GROUP = 32;

// -z preserves spaces in paths. Empty fields separate commit headers from path records.
function parseLog(output: string, known: (path: string) => boolean) {
  const commits: Commit[] = [];
  for (const record of output.split("\0\0")) {
    const [sha, date, title, ...paths] = record.replace(/^\0/u, "").split("\0");
    if (!sha || !date || !/^[0-9a-f]{40,64}$/u.test(sha)) continue;
    const files = paths.map((p) => p.replace(/^\n/u, "")).filter(known);
    if (files.length)
      commits.push({
        sha,
        summary: date + " " + redactKnowledgeGraphEvidenceExcerpt(title ?? "").slice(0, 200),
        files,
      });
  }
  return commits;
}

export async function readProjectHistory(
  input: {
    cwd: string;
    gitRef?: string | undefined;
    signal?: AbortSignal | undefined;
    includeHistory?: boolean;
  },
  known: (path: string) => boolean,
  gap: (message: string, truncated?: boolean) => void,
) {
  const git = async (...args: string[]) => {
    const result = await readGit(input.cwd, args, undefined, input.signal);
    if (result.code !== 0) throw new Error("Cannot read Git metadata");
    return result.stdout;
  };
  const changed = new Set<string>();
  const commits: Commit[] = [];
  const pairs = new Map<string, { a: string; b: string; count: number }>();
  try {
    const ref = input.gitRef?.trim() || "HEAD";
    if (ref.startsWith("-") || /[\p{Cc}]/u.test(ref)) throw new Error("Invalid reference");
    const sha = (await git("rev-parse", "--verify", "--end-of-options", ref + "^{commit}")).trim();
    if (!/^[a-f0-9]{40,64}$/u.test(sha)) throw new Error("Invalid revision");
    for (const result of [
      await git(
        "diff",
        "--relative",
        "--name-only",
        "--no-renames",
        "--no-ext-diff",
        "--no-textconv",
        "-z",
        sha,
        "--",
        ".",
      ),
      await git("ls-files", "--others", "--exclude-standard", "-z", "--", "."),
    ]) {
      for (const path of result.split("\0")) if (known(path)) changed.add(path);
    }
    if (input.includeHistory !== false) {
      const log = await git(
        "log",
        "--relative",
        "--no-renames",
        "--no-show-signature",
        "--name-only",
        "-z",
        "--format=%x00%H%x00%cs%x00%s",
        "--max-count=" + (MAX_HISTORY + 1),
        "--",
        ".",
      );
      const history = parseLog(log, known);
      if (history.length > MAX_HISTORY) gap("Git history limited to the latest 128 commits.", true);
      for (const entry of history.slice(0, MAX_HISTORY)) {
        if (entry.files.length > MAX_GROUP) {
          gap("Large commits excluded from co-change analysis.", true);
          commits.push({ ...entry, files: entry.files.slice(0, MAX_GROUP) });
          continue;
        }
        commits.push(entry);
        entry.files.sort();
        for (const [index, a] of entry.files.entries()) {
          for (const b of entry.files.slice(index + 1)) {
            const key = a + "\0" + b;
            const pair = pairs.get(key) ?? { a, b, count: 0 };
            pair.count++;
            pairs.set(key, pair);
          }
        }
      }
    }
  } catch {
    input.signal?.throwIfAborted();
    gap("Git changes or history unavailable for this checkout or reference.");
  }
  return { changed, commits, pairs: [...pairs.values()].filter((pair) => pair.count >= 2) };
}
