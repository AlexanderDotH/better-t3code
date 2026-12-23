import type { ProjectKnowledgeGraphResult } from "@t3tools/contracts";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  PROJECT_KNOWLEDGE_NOTE_MAX_PATHS,
  ProjectKnowledgeError,
  type ProjectKnowledgeFailureReason,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { msg } from "gt-react";

import { m, type MessageResolver } from "../../betterT3/messages";

const isProjectKnowledgeError = Schema.is(ProjectKnowledgeError);
const NOTE_KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:/-]*$/;
const NOTE_KEY_MAX_CHARS = 48;
const NOTE_KEY_WORDS = 5;

/** A stable note key from the note's text: its first few words, lowercase and dash-joined. */
export function deriveNoteKey(text: string): string {
  const words = text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 0)
    .slice(0, NOTE_KEY_WORDS);
  let key = "";
  for (const word of words) {
    const next = key.length === 0 ? word : `${key}-${word}`;
    if (next.length > NOTE_KEY_MAX_CHARS) break;
    key = next;
  }
  return key.length > 0 ? key : "note";
}

export function isValidNoteKey(key: string): boolean {
  return NOTE_KEY_PATTERN.test(key);
}

export interface ParsedNotePaths {
  readonly paths: ReadonlyArray<string>;
  /** Entries that are absolute or leave the workspace. */
  readonly invalid: ReadonlyArray<string>;
  readonly tooMany: boolean;
}

/** Workspace-relative paths, one per line or comma separated, normalized to forward slashes. */
export function parseNotePaths(value: string): ParsedNotePaths {
  const paths: string[] = [];
  const invalid: string[] = [];
  for (const raw of value.split(/[\n,]/)) {
    const path = raw
      .trim()
      .replaceAll("\\", "/")
      .replace(/^\.\/+/, "");
    if (path.length === 0) continue;
    const absolute = path.startsWith("/") || /^[A-Za-z]:\//.test(path);
    if (absolute || path.split("/").includes("..") || path.length > 512) {
      invalid.push(raw.trim());
      continue;
    }
    if (!paths.includes(path)) paths.push(path);
  }
  return { paths, invalid, tooMany: paths.length > PROJECT_KNOWLEDGE_NOTE_MAX_PATHS };
}

/** The directory part of a workspace path, empty for a file at the root. */
export function parentDirectory(path: string): string {
  const index = path.lastIndexOf("/");
  return index < 0 ? "" : path.slice(0, index);
}

export function baseName(path: string): string {
  const trimmed = path.endsWith("/") ? path.slice(0, -1) : path;
  return trimmed.slice(trimmed.lastIndexOf("/") + 1);
}

/** The text "Add to chat" puts into the composer. */
export function chatReference(path: string, line: number | null): string {
  return line === null ? path : `${path}:${line}`;
}

export function projectKnowledgeFailureReason(
  error: unknown,
): ProjectKnowledgeFailureReason | null {
  return isProjectKnowledgeError(error) ? error.reason : null;
}

export function projectKnowledgeErrorText(error: unknown, resolve: MessageResolver = m): string {
  switch (projectKnowledgeFailureReason(error)) {
    case "workspace_unavailable":
      return resolve(msg("This project's folder is not available on this environment."));
    case "disabled":
      return resolve(msg("Project knowledge is turned off for this environment."));
    case "invalid_path":
      return resolve(msg("That path is not inside this project."));
    case "write_forbidden":
      return resolve(msg("Notes cannot be changed on this environment."));
    case "search_failed":
      return resolve(msg("The search failed. Try again in a moment."));
    case "workspace_too_broad":
      return resolve(
        msg(
          "Project knowledge cannot search a home folder or the root of a drive. Add a project for a folder inside it.",
        ),
      );
    case null:
      return (
        (error instanceof Error ? errorDisplayMessage(error, resolve) : null) ??
        resolve(msg("Project knowledge could not load."))
      );
  }
}

/** Alternate the two sides by neighbour position to keep crossings low without a physics loop. */
export function knowledgeLayout(graph: ProjectKnowledgeGraphResult) {
  const keywords = graph.nodes.filter((node) => node.kind === "keyword");
  const files = graph.nodes.filter((node) => node.kind === "file");
  const adjacent = new Map(graph.nodes.map((node) => [node.id, new Set<string>()]));
  for (const edge of graph.edges) {
    if (edge.kind === "import" || edge.kind === "related") continue;
    adjacent.get(edge.source)?.add(edge.target);
    adjacent.get(edge.target)?.add(edge.source);
  }
  const order = (side: typeof files, opposite: typeof files) => {
    const midpoints = new Map(
      side.map((node) => {
        const positions = opposite.flatMap((other, i) =>
          adjacent.get(node.id)?.has(other.id) ? [i] : [],
        );
        return [
          node.id,
          positions.length ? positions.reduce((a, b) => a + b, 0) / positions.length : Infinity,
        ];
      }),
    );
    side.sort((a, b) => midpoints.get(a.id)! - midpoints.get(b.id)!);
  };
  for (let i = 0; i < 4; i++) {
    order(files, keywords);
    order(keywords, files);
  }
  const height = Math.max(210, keywords.length * 34 + 24, files.length * 44 + 24);
  const position = (list: typeof files, index: number) =>
    12 + ((index + 0.5) / list.length) * (height - 24);
  const y = new Map<string, number>();
  for (const list of [keywords, files])
    list.forEach((node, i) => y.set(node.id, position(list, i)));
  return { keywords, files, height, y };
}
