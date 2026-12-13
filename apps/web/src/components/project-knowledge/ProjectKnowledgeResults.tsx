import type {
  EnvironmentId,
  ProjectKnowledgeFile,
  ProjectKnowledgeNote,
  ProjectKnowledgeScope,
} from "@t3tools/contracts";
import { T, useGT, useMessages, Var } from "gt-react";
import { FolderIcon, MessageSquarePlusIcon, StickyNoteIcon } from "lucide-react";

import { useTheme } from "../../hooks/useTheme";
import { projectKnowledgeEnvironment } from "../../state/projectKnowledge";
import { PierreEntryIcon } from "../chat/PierreEntryIcon";
import { Button } from "../ui/button";
import {
  baseName,
  chatReference,
  parentDirectory,
  projectKnowledgeErrorText,
} from "./projectKnowledge.logic";
import {
  IconAction,
  NoteCard,
  type NoteActions,
  PanelLoading,
  PanelMessage,
} from "./ProjectKnowledgeNotes";
import { useProjectKnowledgeQuery } from "./useProjectKnowledgeQuery";

const FIND_LIMIT = 12;

export function ProjectKnowledgeResults(props: {
  readonly environmentId: EnvironmentId;
  readonly scope: ProjectKnowledgeScope;
  readonly query: string;
  readonly folder: string | null;
  readonly revision: number;
  readonly notesByKey: ReadonlyMap<string, ProjectKnowledgeNote>;
  readonly noteActions: NoteActions;
  readonly onNarrow: (folder: string) => void;
  readonly onOpenSource: (path: string, line: number | null) => void;
  readonly onAddContext?: ((value: string) => void) | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const result = useProjectKnowledgeQuery(
    projectKnowledgeEnvironment.find,
    props.query.length === 0
      ? null
      : {
          environmentId: props.environmentId,
          input: {
            scope: props.scope,
            query: props.query,
            limit: FIND_LIMIT,
            ...(props.folder === null ? {} : { path: props.folder }),
          },
        },
    props.revision,
  );
  if (result.error !== null) {
    return (
      <p className="px-3 py-6 text-center text-xs text-destructive-foreground">
        {projectKnowledgeErrorText(result.error, m)}
      </p>
    );
  }
  if (result.data === null) return <PanelLoading />;
  const { files, areas, notes, truncated } = result.data;
  if (files.length === 0 && notes.length === 0) {
    return (
      <PanelMessage>
        <T>
          Nothing matches “<Var>{props.query}</Var>”. Try other words, or the name of a folder.
        </T>
      </PanelMessage>
    );
  }
  return (
    <div
      className="flex flex-col gap-3 p-2 transition-opacity data-[pending=true]:opacity-60"
      data-pending={result.pending}
      aria-busy={result.pending}
    >
      {notes.length > 0 ? (
        <section aria-label={gt`Notes`} className="flex flex-col gap-1.5">
          <SectionLabel>
            <T>Notes</T>
          </SectionLabel>
          <ul className="flex flex-col gap-1.5">
            {notes.map((note) => (
              <NoteCard
                key={note.key}
                note={props.notesByKey.get(note.key) ?? note}
                actions={props.noteActions}
              />
            ))}
          </ul>
        </section>
      ) : null}
      {areas.length > 0 ? (
        <section aria-label={gt`Folders with the most matches`} className="flex flex-col gap-1.5">
          <SectionLabel>
            <T>Folders</T>
          </SectionLabel>
          <div className="flex flex-wrap gap-1 px-1">
            {areas.map((area) => (
              <Button
                key={area.path}
                size="xs"
                variant="outline"
                className="max-w-full"
                aria-label={gt`Search only in ${{ path: area.path }}`}
                disabled={area.path === props.folder}
                onClick={() => props.onNarrow(area.path)}
              >
                <FolderIcon aria-hidden />
                <span className="truncate font-mono">{area.path}</span>
                <span className="text-muted-foreground tabular-nums">{area.files}</span>
              </Button>
            ))}
          </div>
        </section>
      ) : null}
      {files.length > 0 ? (
        <section aria-label={gt`Files`} className="flex flex-col gap-0.5">
          <SectionLabel>
            <T>Files</T>
          </SectionLabel>
          <ul className="flex flex-col">
            {files.map((file) => (
              <FileResult
                key={file.path}
                file={file}
                onOpenSource={props.onOpenSource}
                onAddContext={props.onAddContext}
                onAddNote={props.noteActions.onAddNote}
              />
            ))}
          </ul>
          {truncated ? (
            <p className="px-2 pt-1 text-2xs text-muted-foreground">
              <T>More matches may exist. Add a word or narrow the search to a folder.</T>
            </p>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}

function SectionLabel({ children }: { readonly children: React.ReactNode }) {
  return (
    <h3 className="px-1.5 text-3xs font-medium tracking-wider text-muted-foreground uppercase">
      {children}
    </h3>
  );
}

function FileResult({
  file,
  onOpenSource,
  onAddContext,
  onAddNote,
}: {
  readonly file: ProjectKnowledgeFile;
  readonly onOpenSource: (path: string, line: number | null) => void;
  readonly onAddContext?: ((value: string) => void) | undefined;
  readonly onAddNote: ((path: string) => void) | undefined;
}) {
  const gt = useGT();
  const { resolvedTheme } = useTheme();
  const directory = parentDirectory(file.path);
  const firstLine = file.lines[0]?.line ?? null;
  return (
    <li className="group/file relative rounded-md hover:bg-accent/40 focus-within:bg-accent/40">
      <button
        type="button"
        className="flex w-full min-w-0 flex-col gap-0.5 rounded-md px-2 pt-1.5 pb-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        onClick={() => onOpenSource(file.path, firstLine)}
      >
        <span className="flex min-w-0 items-center gap-1.5 pe-14">
          <PierreEntryIcon
            pathValue={file.path}
            kind="file"
            theme={resolvedTheme}
            className="size-3.5"
          />
          <span className="min-w-0 truncate text-sm font-medium">{baseName(file.path)}</span>
          {directory ? (
            <span className="min-w-0 flex-1 basis-0 truncate text-xs text-muted-foreground">
              {directory}
            </span>
          ) : null}
        </span>
        {file.reasons.length > 0 ? (
          <span className="truncate ps-5 text-2xs text-muted-foreground">
            {file.reasons.join(" · ")}
          </span>
        ) : null}
      </button>
      {file.lines.length > 0 ? (
        <div className="flex flex-col pb-1 ps-5 pe-2">
          {file.lines.slice(0, 2).map((line) => (
            <button
              key={line.line}
              type="button"
              className="flex min-w-0 items-baseline gap-2 rounded-sm px-1 py-px text-left font-mono text-2xs outline-none hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
              aria-label={gt`Open ${{ path: file.path }} at line ${{ line: line.line }}`}
              onClick={() => onOpenSource(file.path, line.line)}
            >
              <span className="w-7 shrink-0 text-right text-muted-foreground/70 tabular-nums">
                {line.line}
              </span>
              <span className="min-w-0 truncate text-foreground/80">{line.text.trim()}</span>
            </button>
          ))}
        </div>
      ) : null}
      <div className="absolute top-1 right-1 flex gap-0.5 opacity-0 group-hover/file:opacity-100 group-focus-within/file:opacity-100 pointer-coarse:opacity-100">
        {onAddContext ? (
          <IconAction
            label={gt`Add to chat`}
            onClick={() => onAddContext(chatReference(file.path, null))}
          >
            <MessageSquarePlusIcon aria-hidden />
          </IconAction>
        ) : null}
        {onAddNote ? (
          <IconAction label={gt`Add note`} onClick={() => onAddNote(file.path)}>
            <StickyNoteIcon aria-hidden />
          </IconAction>
        ) : null}
      </div>
    </li>
  );
}
