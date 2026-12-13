import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  PROJECT_KNOWLEDGE_NOTE_MAX_CHARS,
  PROJECT_KNOWLEDGE_NOTE_MAX_PATHS,
  type EnvironmentId,
  type ProjectKnowledgeNote,
  type ProjectKnowledgeScope,
} from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import { useId, useState } from "react";

import { projectKnowledgeEnvironment } from "../../state/projectKnowledge";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Textarea } from "../ui/textarea";
import {
  deriveNoteKey,
  isValidNoteKey,
  parseNotePaths,
  projectKnowledgeErrorText,
} from "./projectKnowledge.logic";

export type NoteDraft =
  | {
      readonly mode: "create";
      readonly paths: ReadonlyArray<string>;
      readonly initialText?: string;
    }
  | { readonly mode: "edit"; readonly note: ProjectKnowledgeNote };

/** Adds a note, or changes the text and paths of one; a note's name is fixed once saved. */
export function ProjectKnowledgeNoteDialog(props: {
  readonly environmentId: EnvironmentId;
  readonly scope: ProjectKnowledgeScope;
  readonly draft: NoteDraft | null;
  readonly existingKeys: ReadonlyMap<string, ProjectKnowledgeNote>;
  readonly onClose: () => void;
  readonly onSaved: () => void;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open={props.draft !== null} onOpenChange={(open) => !open && !busy && props.onClose()}>
      <DialogPopup className="max-w-md">
        {props.draft === null ? null : (
          <NoteForm
            key={props.draft.mode === "edit" ? `edit:${props.draft.note.key}` : "create"}
            {...props}
            draft={props.draft}
            busy={busy}
            setBusy={setBusy}
          />
        )}
      </DialogPopup>
    </Dialog>
  );
}

function NoteForm(props: {
  readonly environmentId: EnvironmentId;
  readonly scope: ProjectKnowledgeScope;
  readonly draft: NoteDraft;
  readonly existingKeys: ReadonlyMap<string, ProjectKnowledgeNote>;
  readonly busy: boolean;
  readonly setBusy: (busy: boolean) => void;
  readonly onSaved: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const save = useAtomCommand(projectKnowledgeEnvironment.saveNote, { reportFailure: false });
  const formId = useId();
  const editing = props.draft.mode === "edit" ? props.draft.note : null;
  const [text, setText] = useState(
    props.draft.mode === "create" ? (props.draft.initialText ?? "") : props.draft.note.text,
  );
  const [chosenKey, setChosenKey] = useState<string | null>(editing?.key ?? null);
  const [pathsText, setPathsText] = useState(
    (editing?.paths ?? (props.draft.mode === "create" ? props.draft.paths : [])).join("\n"),
  );
  const [error, setError] = useState<string | null>(null);
  const key = chosenKey ?? deriveNoteKey(text);
  const parsed = parseNotePaths(pathsText);
  const keyTaken = editing === null && props.existingKeys.has(key);
  const problem =
    text.trim().length === 0
      ? null
      : !isValidNoteKey(key)
        ? gt`A name starts with a letter or digit and uses only letters, digits, dots, dashes, colons and slashes.`
        : keyTaken
          ? gt`A note with this name already exists. Choose another name or edit that note.`
          : parsed.invalid.length > 0
            ? gt`Paths are relative to the project, like apps/web/src. Check: ${{ path: parsed.invalid[0] ?? "" }}`
            : parsed.tooMany
              ? gt`A note can point at up to ${{ count: PROJECT_KNOWLEDGE_NOTE_MAX_PATHS }} paths.`
              : null;
  const canSave = !props.busy && text.trim().length > 0 && problem === null;

  const submit = async () => {
    if (!canSave) return;
    props.setBusy(true);
    setError(null);
    const result = await save({
      environmentId: props.environmentId,
      input: { scope: props.scope, key, text: text.trim(), paths: [...parsed.paths] },
    });
    props.setBusy(false);
    if (result._tag === "Failure") {
      setError(projectKnowledgeErrorText(squashAtomCommandFailure(result), m));
      return;
    }
    props.onSaved();
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle size="sm">{editing ? gt`Edit note` : gt`Add note`}</DialogTitle>
        <DialogDescription>
          <T>
            Write down where something lives, so agents and you find it faster next time. Notes are
            stored in this project's memory on this environment.
          </T>
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <form
          id={formId}
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <div className="grid gap-1.5">
            <Label htmlFor="project-knowledge-note-text">
              <T>Note</T>
            </Label>
            <Textarea
              id="project-knowledge-note-text"
              value={text}
              rows={3}
              maxLength={PROJECT_KNOWLEDGE_NOTE_MAX_CHARS}
              placeholder={gt`Sign-in and session handling live in the auth folder.`}
              disabled={props.busy}
              autoFocus
              onChange={(event) => setText(event.currentTarget.value)}
            />
            <p className="text-xs text-muted-foreground">
              <T>
                Use #keywords to link concepts to these files. Leave paths empty to connect keywords
                directly.
              </T>
            </p>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="project-knowledge-note-paths">
              <T>Paths</T>
            </Label>
            <Textarea
              id="project-knowledge-note-paths"
              variant="code"
              size="sm"
              value={pathsText}
              rows={2}
              placeholder="apps/server/src/auth"
              disabled={props.busy}
              onChange={(event) => setPathsText(event.currentTarget.value)}
            />
            <p className="text-xs text-muted-foreground">
              <T>Files or folders in this project, one per line.</T>
            </p>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="project-knowledge-note-key">
              <T>Name</T>
            </Label>
            <Input
              id="project-knowledge-note-key"
              size="sm"
              value={key}
              maxLength={80}
              disabled={props.busy || editing !== null}
              onChange={(event) => setChosenKey(event.currentTarget.value.trim())}
            />
            <p className="text-xs text-muted-foreground">
              {editing ? (
                <T>The name identifies the note and stays the same.</T>
              ) : (
                <T>
                  A short name that identifies the note. It follows the text until you change it.
                </T>
              )}
            </p>
          </div>
          {(problem ?? error) ? (
            <p aria-live="polite" className="text-xs text-destructive-foreground">
              {problem ?? error}
            </p>
          ) : null}
        </form>
      </DialogPanel>
      <DialogFooter>
        <DialogClose render={<Button type="button" variant="outline" disabled={props.busy} />}>
          <T>Cancel</T>
        </DialogClose>
        <Button type="submit" form={formId} disabled={!canSave}>
          {props.busy ? gt`Saving…` : gt`Save note`}
        </Button>
      </DialogFooter>
    </>
  );
}
