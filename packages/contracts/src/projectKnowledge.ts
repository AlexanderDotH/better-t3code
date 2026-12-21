import * as Schema from "effect/Schema";

import {
  NonNegativeInt,
  PositiveInt,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { ProjectMemoryStableKey } from "./projectMemory.ts";

export const PROJECT_KNOWLEDGE_QUERY_MAX_CHARS = 400;
export const PROJECT_KNOWLEDGE_FIND_DEFAULT_LIMIT = 5;
const PROJECT_KNOWLEDGE_FIND_MAX_LIMIT = 20;
export const PROJECT_KNOWLEDGE_PLACE_MAX_PLACEMENTS = 3;
export const PROJECT_KNOWLEDGE_MAP_DEFAULT_DEPTH = 2;
const PROJECT_KNOWLEDGE_MAP_MAX_DEPTH = 4;
export const PROJECT_KNOWLEDGE_MAP_MAX_ENTRIES = 80;
export const PROJECT_KNOWLEDGE_NOTE_MAX_PATHS = 8;
export const PROJECT_KNOWLEDGE_NOTE_MAX_CHARS = 2_000;

/** The checkout a question is about: a thread's worktree, or the project's root without one. */
export const ProjectKnowledgeScope = Schema.Struct({
  projectId: ProjectId,
  threadId: Schema.optionalKey(ThreadId),
});
export type ProjectKnowledgeScope = typeof ProjectKnowledgeScope.Type;

/** Relative to the workspace root, with forward slashes and no leading slash. */
export const ProjectKnowledgePath = Schema.String.check(
  Schema.isNonEmpty(),
  Schema.isMaxLength(512),
);
export type ProjectKnowledgePath = typeof ProjectKnowledgePath.Type;

const Query = TrimmedNonEmptyString.check(Schema.isMaxLength(PROJECT_KNOWLEDGE_QUERY_MAX_CHARS));

/** A project memory entry of the `code-map` section: what someone learned about where things live. */
export const ProjectKnowledgeNote = Schema.Struct({
  key: ProjectMemoryStableKey,
  text: Schema.String,
  paths: Schema.Array(ProjectKnowledgePath),
  /** The paths of this note that no longer exist in the checkout. */
  missingPaths: Schema.Array(ProjectKnowledgePath),
});
export type ProjectKnowledgeNote = typeof ProjectKnowledgeNote.Type;

export const ProjectKnowledgeMatchLine = Schema.Struct({
  line: PositiveInt,
  text: Schema.String,
});
export type ProjectKnowledgeMatchLine = typeof ProjectKnowledgeMatchLine.Type;

export const ProjectKnowledgeFile = Schema.Struct({
  path: ProjectKnowledgePath,
  /** Why the file ranks here, most important first, such as "path: auth" or "note: sessions". */
  reasons: Schema.Array(Schema.String),
  lines: Schema.Array(ProjectKnowledgeMatchLine),
  keywords: Schema.optionalKey(Schema.Array(Schema.String)),
});
export type ProjectKnowledgeFile = typeof ProjectKnowledgeFile.Type;

export const ProjectKnowledgeArea = Schema.Struct({
  /** A directory. */
  path: ProjectKnowledgePath,
  /** How many matching files it holds. */
  files: NonNegativeInt,
});
export type ProjectKnowledgeArea = typeof ProjectKnowledgeArea.Type;

const findFields = {
  query: Query,
  /** Limits the search to this directory. */
  path: Schema.optionalKey(ProjectKnowledgePath),
  limit: Schema.optionalKey(
    PositiveInt.check(Schema.isLessThanOrEqualTo(PROJECT_KNOWLEDGE_FIND_MAX_LIMIT)),
  ),
};
export const ProjectKnowledgeFindInput = Schema.Struct({
  scope: ProjectKnowledgeScope,
  ...findFields,
});
export type ProjectKnowledgeFindInput = typeof ProjectKnowledgeFindInput.Type;

export const ProjectKnowledgeFindResult = Schema.Struct({
  files: Schema.Array(ProjectKnowledgeFile),
  /** The directories holding the most matching files, at most three. */
  areas: Schema.Array(ProjectKnowledgeArea),
  notes: Schema.Array(ProjectKnowledgeNote),
  /** The search stopped early, so more matches may exist. */
  truncated: Schema.Boolean,
});
export type ProjectKnowledgeFindResult = typeof ProjectKnowledgeFindResult.Type;

const placeFields = { description: Query };
export const ProjectKnowledgePlaceInput = Schema.Struct({
  scope: ProjectKnowledgeScope,
  ...placeFields,
});
export type ProjectKnowledgePlaceInput = typeof ProjectKnowledgePlaceInput.Type;

export const ProjectKnowledgePlacement = Schema.Struct({
  directory: ProjectKnowledgePath,
  /** Existing files there that resemble what is being added. */
  examples: Schema.Array(ProjectKnowledgePath),
  /** How files there are named, or empty when no pattern shows. */
  pattern: Schema.String,
  /** Instruction files that apply to the directory, nearest first. */
  rules: Schema.Array(ProjectKnowledgePath),
  notes: Schema.Array(ProjectKnowledgeNote),
  reasons: Schema.Array(Schema.String),
});
export type ProjectKnowledgePlacement = typeof ProjectKnowledgePlacement.Type;

export const ProjectKnowledgePlaceResult = Schema.Struct({
  placements: Schema.Array(ProjectKnowledgePlacement),
  truncated: Schema.Boolean,
});
export type ProjectKnowledgePlaceResult = typeof ProjectKnowledgePlaceResult.Type;

const mapFields = {
  /** The directory to describe; the workspace root when omitted. */
  path: Schema.optionalKey(ProjectKnowledgePath),
  depth: Schema.optionalKey(
    PositiveInt.check(Schema.isLessThanOrEqualTo(PROJECT_KNOWLEDGE_MAP_MAX_DEPTH)),
  ),
};
export const ProjectKnowledgeMapInput = Schema.Struct({
  scope: ProjectKnowledgeScope,
  ...mapFields,
});
export type ProjectKnowledgeMapInput = typeof ProjectKnowledgeMapInput.Type;

export const ProjectKnowledgeMapEntry = Schema.Struct({
  /** A directory below the requested one. */
  path: ProjectKnowledgePath,
  /** 1 for a direct child of the requested directory. */
  depth: PositiveInt,
  /** Files below it, at any depth. */
  files: NonNegativeInt,
  /** Its most common file extensions without the dot, most frequent first, at most three. */
  extensions: Schema.Array(Schema.String),
  /** The name a manifest in this directory declares, such as package.json. */
  packageName: Schema.optionalKey(Schema.String),
  /** Notes that point into this directory. */
  noteKeys: Schema.Array(ProjectMemoryStableKey),
});
export type ProjectKnowledgeMapEntry = typeof ProjectKnowledgeMapEntry.Type;

export const ProjectKnowledgeMapResult = Schema.Struct({
  /** The described directory; empty for the workspace root. */
  root: Schema.String,
  entries: Schema.Array(ProjectKnowledgeMapEntry),
  /** Files directly in the described directory. */
  files: Schema.Array(ProjectKnowledgePath),
  truncated: Schema.Boolean,
});
export type ProjectKnowledgeMapResult = typeof ProjectKnowledgeMapResult.Type;

const graphFields = {
  query: Schema.optionalKey(Query),
  path: Schema.optionalKey(ProjectKnowledgePath),
  /** Centre the graph on this indexed file in the current checkout. */
  file: Schema.optionalKey(ProjectKnowledgePath),
};
export const ProjectKnowledgeGraphInput = Schema.Struct({
  scope: ProjectKnowledgeScope,
  ...graphFields,
});
export type ProjectKnowledgeGraphInput = typeof ProjectKnowledgeGraphInput.Type;

export const ProjectKnowledgeGraphNode = Schema.Struct({
  id: TrimmedNonEmptyString,
  kind: Schema.Literals(["keyword", "file"]),
  label: TrimmedNonEmptyString,
  path: Schema.optionalKey(ProjectKnowledgePath),
});
export type ProjectKnowledgeGraphNode = typeof ProjectKnowledgeGraphNode.Type;

export const ProjectKnowledgeGraphEdge = Schema.Struct({
  source: TrimmedNonEmptyString,
  target: TrimmedNonEmptyString,
  kind: Schema.Literals(["name", "symbol", "mention", "note", "import", "related"]),
  /** The line belongs to the target file, except for imports where it belongs to the source. */
  line: Schema.optionalKey(PositiveInt),
  /** Declaration name or note key, never a source excerpt. */
  evidence: Schema.optionalKey(Schema.String),
});
export type ProjectKnowledgeGraphEdge = typeof ProjectKnowledgeGraphEdge.Type;
export const ProjectKnowledgeGraphResult = Schema.Struct({
  nodes: Schema.Array(ProjectKnowledgeGraphNode),
  edges: Schema.Array(ProjectKnowledgeGraphEdge),
  truncated: Schema.Boolean,
});
export type ProjectKnowledgeGraphResult = typeof ProjectKnowledgeGraphResult.Type;

export const ProjectKnowledgeNotesInput = Schema.Struct({ scope: ProjectKnowledgeScope });
export type ProjectKnowledgeNotesInput = typeof ProjectKnowledgeNotesInput.Type;

export const ProjectKnowledgeNotesResult = Schema.Struct({
  notes: Schema.Array(ProjectKnowledgeNote),
  /** False when project memory is off for this project, so notes cannot be saved. */
  writable: Schema.Boolean,
});
export type ProjectKnowledgeNotesResult = typeof ProjectKnowledgeNotesResult.Type;

export const ProjectKnowledgeSaveNoteInput = Schema.Struct({
  scope: ProjectKnowledgeScope,
  key: ProjectMemoryStableKey,
  text: TrimmedNonEmptyString.check(Schema.isMaxLength(PROJECT_KNOWLEDGE_NOTE_MAX_CHARS)),
  paths: Schema.Array(ProjectKnowledgePath).check(
    Schema.isMaxLength(PROJECT_KNOWLEDGE_NOTE_MAX_PATHS),
  ),
});
export type ProjectKnowledgeSaveNoteInput = typeof ProjectKnowledgeSaveNoteInput.Type;

export const ProjectKnowledgeDeleteNoteInput = Schema.Struct({
  scope: ProjectKnowledgeScope,
  key: ProjectMemoryStableKey,
});
export type ProjectKnowledgeDeleteNoteInput = typeof ProjectKnowledgeDeleteNoteInput.Type;

export const ProjectKnowledgeDeleteNoteResult = Schema.Struct({ deleted: Schema.Boolean });
export type ProjectKnowledgeDeleteNoteResult = typeof ProjectKnowledgeDeleteNoteResult.Type;

export const ProjectKnowledgeFailureReason = Schema.Literals([
  "workspace_unavailable",
  "disabled",
  "invalid_path",
  "write_forbidden",
  "search_failed",
  "workspace_too_broad",
]);
export type ProjectKnowledgeFailureReason = typeof ProjectKnowledgeFailureReason.Type;

export class ProjectKnowledgeError extends Schema.TaggedError<ProjectKnowledgeError>()(
  "ProjectKnowledgeError",
  {
    reason: ProjectKnowledgeFailureReason,
    detail: Schema.optionalKey(Schema.String),
  },
) {
  override get message(): string {
    return this.detail ?? "Project knowledge is unavailable.";
  }
}

/** The `project_knowledge` MCP tool. The server takes the scope from the authenticated thread. */
export const ProjectKnowledgeToolInput = Schema.Union([
  Schema.Struct({ action: Schema.Literal("find"), ...findFields }),
  Schema.Struct({ action: Schema.Literal("place"), ...placeFields }),
  Schema.Struct({ action: Schema.Literal("map"), ...mapFields }),
  Schema.Struct({ action: Schema.Literal("graph"), ...graphFields }),
]);
export type ProjectKnowledgeToolInput = typeof ProjectKnowledgeToolInput.Type;

export const ProjectKnowledgeToolResult = Schema.Union([
  Schema.Struct({ action: Schema.Literal("find"), result: ProjectKnowledgeFindResult }),
  Schema.Struct({ action: Schema.Literal("place"), result: ProjectKnowledgePlaceResult }),
  Schema.Struct({ action: Schema.Literal("map"), result: ProjectKnowledgeMapResult }),
  Schema.Struct({ action: Schema.Literal("graph"), result: ProjectKnowledgeGraphResult }),
]);
export type ProjectKnowledgeToolResult = typeof ProjectKnowledgeToolResult.Type;
