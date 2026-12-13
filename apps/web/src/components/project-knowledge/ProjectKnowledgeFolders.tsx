import type {
  EnvironmentId,
  ProjectKnowledgeMapEntry,
  ProjectKnowledgeScope,
} from "@t3tools/contracts";
import { part, plural, T, useGT, useMessages } from "gt-react";
import { ChevronDownIcon, ChevronRightIcon, StickyNoteIcon } from "lucide-react";
import { useState } from "react";

import { useTheme } from "../../hooks/useTheme";
import { projectKnowledgeEnvironment } from "../../state/projectKnowledge";
import { PierreEntryIcon } from "../chat/PierreEntryIcon";
import { baseName, projectKnowledgeErrorText } from "./projectKnowledge.logic";
import { IconAction, PanelLoading, PanelMessage } from "./ProjectKnowledgeNotes";
import { useProjectKnowledgeQuery } from "./useProjectKnowledgeQuery";

interface FolderTreeProps {
  readonly environmentId: EnvironmentId;
  readonly scope: ProjectKnowledgeScope;
  readonly revision: number;
  readonly onOpenSource: (path: string, line: number | null) => void;
  readonly onAddNote: ((path: string) => void) | undefined;
}

/** The project's folders, loaded one level at a time as they open. */
export function ProjectKnowledgeFolders(props: FolderTreeProps) {
  return (
    <div className="p-1.5" role="tree">
      <FolderChildren {...props} path={null} level={0} />
    </div>
  );
}

function FolderChildren(
  props: FolderTreeProps & { readonly path: string | null; readonly level: number },
) {
  const m = useMessages();
  const { resolvedTheme } = useTheme();
  const result = useProjectKnowledgeQuery(
    projectKnowledgeEnvironment.map,
    {
      environmentId: props.environmentId,
      input: { scope: props.scope, depth: 1, ...(props.path === null ? {} : { path: props.path }) },
    },
    props.revision,
  );
  if (result.error !== null) {
    return (
      <p
        className="py-1.5 text-xs text-destructive-foreground"
        style={{ paddingInlineStart: indent(props.level) }}
      >
        {projectKnowledgeErrorText(result.error, m)}
      </p>
    );
  }
  if (result.data === null) {
    return props.level === 0 ? <PanelLoading /> : null;
  }
  const folders = result.data.entries.filter((entry) => entry.depth === 1);
  if (props.level === 0 && folders.length === 0 && result.data.files.length === 0) {
    return (
      <PanelMessage>
        <T>This project has no files yet.</T>
      </PanelMessage>
    );
  }
  return (
    <ul role="group" className="flex flex-col">
      {folders.map((entry) => (
        <FolderRow key={entry.path} {...props} entry={entry} />
      ))}
      {result.data.files.map((path) => (
        <li key={path} role="treeitem" className="group/row relative">
          <button
            type="button"
            className="flex h-7 w-full min-w-0 items-center gap-1.5 rounded-md pe-8 text-left text-sm outline-none hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            style={{ paddingInlineStart: indent(props.level) + 18 }}
            onClick={() => props.onOpenSource(path, null)}
          >
            <PierreEntryIcon
              pathValue={path}
              kind="file"
              theme={resolvedTheme}
              className="size-3.5"
            />
            <span className="min-w-0 truncate">{baseName(path)}</span>
          </button>
          <AddNoteButton path={path} onAddNote={props.onAddNote} />
        </li>
      ))}
      {result.data.truncated ? (
        <li
          className="py-1 text-2xs text-muted-foreground"
          style={{ paddingInlineStart: indent(props.level) + 18 }}
        >
          <T>More entries are not shown. Search to find them.</T>
        </li>
      ) : null}
    </ul>
  );
}

function FolderRow(
  props: FolderTreeProps & { readonly entry: ProjectKnowledgeMapEntry; readonly level: number },
) {
  const gt = useGT();
  const { resolvedTheme } = useTheme();
  const [open, setOpen] = useState(false);
  const { entry } = props;
  const Chevron = open ? ChevronDownIcon : ChevronRightIcon;
  return (
    <li role="treeitem" aria-expanded={open}>
      <div className="group/row relative">
        <button
          type="button"
          className="flex h-7 w-full min-w-0 items-center gap-1.5 rounded-md pe-8 text-left text-sm outline-none hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          style={{ paddingInlineStart: indent(props.level) }}
          onClick={() => setOpen(!open)}
        >
          <Chevron aria-hidden className="size-3 shrink-0 text-muted-foreground" />
          <PierreEntryIcon
            pathValue={entry.path}
            kind="directory"
            theme={resolvedTheme}
            className="size-3.5"
          />
          <span className="min-w-0 truncate">{baseName(entry.path)}</span>
          {entry.packageName ? (
            <span className="min-w-0 truncate font-mono text-2xs text-muted-foreground">
              {entry.packageName}
            </span>
          ) : null}
          <span className="ms-auto flex shrink-0 items-center gap-2 text-2xs text-muted-foreground tabular-nums">
            {entry.noteKeys.length > 0 ? (
              <span
                className="flex items-center gap-0.5"
                aria-label={noteCountLabel(gt, entry.noteKeys.length)}
              >
                <StickyNoteIcon aria-hidden className="size-3" />
                {entry.noteKeys.length}
              </span>
            ) : null}
            <span aria-label={fileCountLabel(gt, entry.files)}>{entry.files}</span>
          </span>
        </button>
        <AddNoteButton path={entry.path} onAddNote={props.onAddNote} />
      </div>
      {open ? <FolderChildren {...props} path={entry.path} level={props.level + 1} /> : null}
    </li>
  );
}

function AddNoteButton({
  path,
  onAddNote,
}: {
  readonly path: string;
  readonly onAddNote: ((path: string) => void) | undefined;
}) {
  const gt = useGT();
  if (!onAddNote) return null;
  return (
    <div className="absolute top-0.5 right-0.5 opacity-0 group-hover/row:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100">
      <IconAction
        label={gt`Add note about ${{ name: baseName(path) }}`}
        onClick={() => onAddNote(path)}
      >
        <StickyNoteIcon aria-hidden />
      </IconAction>
    </div>
  );
}

function noteCountLabel(gt: ReturnType<typeof useGT>, count: number) {
  return gt`${plural({ count }, { one: part`${{ count }} note`, other: part`${{ count }} notes` })}`;
}

function fileCountLabel(gt: ReturnType<typeof useGT>, count: number) {
  return gt`${plural({ count }, { one: part`${{ count }} file`, other: part`${{ count }} files` })}`;
}

function indent(level: number): number {
  return 6 + level * 14;
}
