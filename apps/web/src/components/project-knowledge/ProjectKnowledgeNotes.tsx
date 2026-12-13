import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type {
  EnvironmentId,
  ProjectKnowledgeNote,
  ProjectKnowledgeNotesResult,
  ProjectKnowledgeScope,
} from "@t3tools/contracts";
import { T, useGT, useMessages, Var } from "gt-react";
import { PencilIcon, StickyNoteIcon, Trash2Icon, TriangleAlertIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { projectKnowledgeEnvironment } from "../../state/projectKnowledge";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { projectKnowledgeErrorText } from "./projectKnowledge.logic";
import type { ProjectKnowledgeQuery } from "./useProjectKnowledgeQuery";

export interface NoteActions {
  readonly canEdit: boolean;
  readonly canDelete: boolean;
  /** Absent when notes cannot be written here. */
  readonly onAddNote: ((path: string) => void) | undefined;
  readonly onEdit: (note: ProjectKnowledgeNote) => void;
  readonly onDelete: (note: ProjectKnowledgeNote) => void;
}

/** An icon button with its label as a tooltip. */
export function IconAction(props: {
  readonly label: string;
  readonly variant?: "ghost-muted" | "ghost-destructive";
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            size="icon-xs"
            variant={props.variant ?? "ghost-muted"}
            aria-label={props.label}
            onClick={props.onClick}
          />
        }
      >
        {props.children}
      </TooltipTrigger>
      <TooltipPopup>{props.label}</TooltipPopup>
    </Tooltip>
  );
}

export function PanelMessage({ children }: { readonly children: ReactNode }) {
  return <p className="px-3 py-6 text-center text-xs text-muted-foreground">{children}</p>;
}

export function PanelLoading() {
  return (
    <div className="flex justify-center px-3 py-6">
      <Spinner size="md" tone="muted" />
    </div>
  );
}

export function NoteCard({
  note,
  actions,
}: {
  readonly note: ProjectKnowledgeNote;
  readonly actions: NoteActions;
}) {
  const gt = useGT();
  const missing = new Set(note.missingPaths);
  return (
    <li className="group/note flex flex-col gap-1.5 rounded-md border border-border/60 bg-card/40 px-2.5 py-2">
      <div className="flex min-w-0 items-center gap-1.5">
        <StickyNoteIcon aria-hidden className="size-3 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate font-mono text-2xs text-muted-foreground">
          {note.key}
        </span>
        {actions.canEdit ? (
          <IconAction label={gt`Edit note`} onClick={() => actions.onEdit(note)}>
            <PencilIcon aria-hidden />
          </IconAction>
        ) : null}
        {actions.canDelete ? (
          <IconAction
            label={gt`Delete note`}
            variant="ghost-destructive"
            onClick={() => actions.onDelete(note)}
          >
            <Trash2Icon aria-hidden />
          </IconAction>
        ) : null}
      </div>
      <p className="text-sm whitespace-pre-wrap wrap-anywhere">{note.text}</p>
      {note.paths.length > 0 ? (
        <ul className="flex flex-wrap gap-1" aria-label={gt`Paths`}>
          {note.paths.map((path) => (
            <li
              key={path}
              className={
                missing.has(path)
                  ? "flex max-w-full items-center gap-1 rounded-sm border border-warning/40 bg-warning/8 px-1 font-mono text-2xs text-warning-foreground"
                  : "max-w-full truncate rounded-sm border border-border/70 px-1 font-mono text-2xs text-muted-foreground"
              }
            >
              {missing.has(path) ? (
                <>
                  <TriangleAlertIcon aria-hidden className="size-3 shrink-0" />
                  <span className="truncate line-through">{path}</span>
                  <span className="sr-only">{gt`(missing)`}</span>
                </>
              ) : (
                path
              )}
            </li>
          ))}
        </ul>
      ) : null}
      {missing.size > 0 ? (
        <p className="text-2xs text-warning-foreground">
          <T>A marked path no longer exists in this checkout.</T>
        </p>
      ) : null}
    </li>
  );
}

export function ProjectKnowledgeNotes({
  notes,
  writable,
  canWrite,
  noteActions,
  onRetry,
}: {
  readonly notes: ProjectKnowledgeQuery<ProjectKnowledgeNotesResult>;
  readonly writable: boolean;
  readonly canWrite: boolean;
  readonly noteActions: NoteActions;
  readonly onRetry: () => void;
}) {
  const m = useMessages();
  if (notes.data === null) {
    if (notes.error !== null) {
      return (
        <div className="flex flex-col items-center gap-2 px-3 py-6 text-center">
          <p className="text-xs text-destructive-foreground">
            {projectKnowledgeErrorText(notes.error, m)}
          </p>
          <Button size="xs" variant="outline" onClick={onRetry}>
            <T>Retry</T>
          </Button>
        </div>
      );
    }
    return <PanelLoading />;
  }
  return (
    <div className="flex flex-col gap-2 p-2">
      {!writable ? (
        <p className="rounded-md bg-muted/50 px-2.5 py-1.5 text-xs text-muted-foreground">
          <T>Notes are read-only: project memory is off for this project.</T>
        </p>
      ) : !canWrite ? (
        <p className="rounded-md bg-muted/50 px-2.5 py-1.5 text-xs text-muted-foreground">
          <T>Notes are read-only: your session on this environment cannot change them.</T>
        </p>
      ) : null}
      {notes.data.notes.length === 0 ? (
        <PanelMessage>
          {writable && canWrite ? (
            <T>
              No notes yet. Agents save a note here when they find out where something lives, and
              you can add your own.
            </T>
          ) : (
            <T>No notes yet. Agents save a note here when they find out where something lives.</T>
          )}
        </PanelMessage>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {notes.data.notes.map((note) => (
            <NoteCard key={note.key} note={note} actions={noteActions} />
          ))}
        </ul>
      )}
    </div>
  );
}

export function ProjectKnowledgeDeleteNoteDialog({
  environmentId,
  scope,
  note,
  onClose,
  onDeleted,
}: {
  readonly environmentId: EnvironmentId;
  readonly scope: ProjectKnowledgeScope;
  readonly note: ProjectKnowledgeNote | null;
  readonly onClose: () => void;
  readonly onDeleted: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const remove = useAtomCommand(projectKnowledgeEnvironment.deleteNote, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const confirm = async () => {
    if (note === null) return;
    setBusy(true);
    setError(null);
    const result = await remove({ environmentId, input: { scope, key: note.key } });
    setBusy(false);
    if (result._tag === "Failure") {
      setError(projectKnowledgeErrorText(squashAtomCommandFailure(result), m));
      return;
    }
    onDeleted();
  };

  return (
    <AlertDialog
      open={note !== null}
      onOpenChange={(open) => {
        if (open || busy) return;
        setError(null);
        onClose();
      }}
    >
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>
            <T>
              Delete the note “<Var>{note?.key ?? ""}</Var>”?
            </T>
          </AlertDialogTitle>
          <AlertDialogDescription>
            <T>Agents will no longer see it. This cannot be undone.</T>
          </AlertDialogDescription>
          {error ? (
            <p aria-live="polite" className="text-sm text-destructive-foreground">
              {error}
            </p>
          ) : null}
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose render={<Button variant="outline" disabled={busy} />}>
            <T>Cancel</T>
          </AlertDialogClose>
          <Button variant="destructive" disabled={busy} onClick={() => void confirm()}>
            {busy ? gt`Deleting…` : gt`Delete note`}
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}
