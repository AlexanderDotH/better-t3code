import { useAtomValue } from "@effect/atom-react";
import {
  type EnvironmentId,
  type ProjectId,
  type ProjectKnowledgeNote,
  type ProjectKnowledgeScope,
  resolveBetterT3FeatureFlag,
  type ThreadId,
} from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { FolderSearchIcon, PlusIcon, SearchIcon, XIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { useEnvironmentSettings } from "../../hooks/useSettings";
import { useDebouncedValue } from "../../state/queries";
import { projectKnowledgeEnvironment } from "../../state/projectKnowledge";
import { serverEnvironment } from "../../state/server";
import { Button } from "../ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "../ui/empty";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../ui/input-group";
import { ScrollArea } from "../ui/scroll-area";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { projectKnowledgeFailureReason } from "./projectKnowledge.logic";
import { ProjectKnowledgeGraph } from "./ProjectKnowledgeGraph";
import { ProjectKnowledgeFolders } from "./ProjectKnowledgeFolders";
import { ProjectKnowledgeNoteDialog, type NoteDraft } from "./ProjectKnowledgeNoteDialog";
import { ProjectKnowledgeDeleteNoteDialog, ProjectKnowledgeNotes } from "./ProjectKnowledgeNotes";
import { ProjectKnowledgeResults } from "./ProjectKnowledgeResults";
import { useProjectKnowledgeQuery } from "./useProjectKnowledgeQuery";

const SEARCH_DEBOUNCE_MS = 250;

export interface ProjectKnowledgePanelProps {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  /** A server thread whose worktree the search runs in; the project's root without one. */
  readonly threadId?: ThreadId | undefined;
  readonly onOpenSource: (path: string, line: number | null) => void;
  readonly onAddContext?: ((value: string) => void) | undefined;
  readonly onOpenSettings?: (() => void) | undefined;
}

function ProjectKnowledgeNotice(props: {
  readonly title: string;
  readonly description?: string | null;
  readonly children?: ReactNode;
}) {
  return (
    <Empty size="compact">
      <EmptyMedia variant="icon">
        <FolderSearchIcon />
      </EmptyMedia>
      <EmptyHeader>
        <EmptyTitle>{props.title}</EmptyTitle>
        {props.description ? <EmptyDescription>{props.description}</EmptyDescription> : null}
      </EmptyHeader>
      {props.children ? <EmptyContent>{props.children}</EmptyContent> : null}
    </Empty>
  );
}

function SwitchedOffNotice({
  onOpenSettings,
}: {
  readonly onOpenSettings?: (() => void) | undefined;
}) {
  const gt = useGT();
  return (
    <ProjectKnowledgeNotice
      title={gt`Project knowledge is off`}
      description={gt`Turn it on in Better T3 settings to search this project and keep notes about where things live.`}
    >
      {onOpenSettings ? (
        <Button size="sm" variant="outline" onClick={onOpenSettings}>
          <T>Open settings</T>
        </Button>
      ) : null}
    </ProjectKnowledgeNotice>
  );
}

/** Search, folders and notes of one project, for the right panel. */
export function ProjectKnowledgePanel(props: ProjectKnowledgePanelProps) {
  const gt = useGT();
  const capability = useAtomValue(
    serverEnvironment.configValueAtom(props.environmentId),
    (config) =>
      config === null || config === undefined
        ? null
        : (config.environment.capabilities.projectKnowledgeVersion ?? 0),
  );
  const enabled = useEnvironmentSettings(props.environmentId, (settings) =>
    resolveBetterT3FeatureFlag(settings.betterT3Environment, "knowledge.graph"),
  );
  if (capability === null) return null;
  if (capability < 1) {
    return (
      <ProjectKnowledgeNotice
        title={gt`Project knowledge`}
        description={gt`Update T3 Code on this environment to use project knowledge.`}
      />
    );
  }
  if (!enabled) return <SwitchedOffNotice onOpenSettings={props.onOpenSettings} />;
  return (
    <ProjectKnowledgeBrowser
      key={JSON.stringify([props.environmentId, props.projectId, props.threadId])}
      {...props}
      supportsGraph={capability >= 2}
    />
  );
}

type Tab = "folders" | "notes" | "graph";

function ProjectKnowledgeBrowser(props: ProjectKnowledgePanelProps & { supportsGraph: boolean }) {
  const gt = useGT();
  const { environmentId } = props;
  const scope: ProjectKnowledgeScope = {
    projectId: props.projectId,
    ...(props.threadId === undefined ? {} : { threadId: props.threadId }),
  };
  const [query, setQuery] = useState("");
  const [submitted, setSubmitted] = useState<string | null>(null);
  const [folder, setFolder] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("folders");
  const [revision, setRevision] = useState(0);
  const [draft, setDraft] = useState<NoteDraft | null>(null);
  const [deleting, setDeleting] = useState<ProjectKnowledgeNote | null>(null);
  const trimmed = query.trim();
  const debounced = useDebouncedValue(trimmed, SEARCH_DEBOUNCE_MS);
  const searchText = submitted === trimmed ? trimmed : debounced;
  const searching = trimmed.length > 0;
  const graph = props.supportsGraph && tab === "graph";

  const notes = useProjectKnowledgeQuery(
    projectKnowledgeEnvironment.notes,
    { environmentId, input: { scope } },
    revision,
  );
  const canWrite = useAtomValue(projectKnowledgeEnvironment.saveNote.permissionAtom(environmentId));
  const canDelete = useAtomValue(
    projectKnowledgeEnvironment.deleteNote.permissionAtom(environmentId),
  );
  const writable = notes.data?.writable === true;
  const notesByKey = new Map((notes.data?.notes ?? []).map((note) => [note.key, note]));
  const editable = writable && canWrite;
  const noteActions = {
    canEdit: editable,
    canDelete: writable && canDelete,
    onAddNote: editable ? (path: string) => setDraft({ mode: "create", paths: [path] }) : undefined,
    onEdit: (note: ProjectKnowledgeNote) => setDraft({ mode: "edit", note }),
    onDelete: (note: ProjectKnowledgeNote) => setDeleting(note),
  };
  const changed = () => setRevision((current) => current + 1);

  if (projectKnowledgeFailureReason(notes.error) === "disabled") {
    return <SwitchedOffNotice onOpenSettings={props.onOpenSettings} />;
  }

  const searchLabel = gt`Where does something live?`;
  return (
    <div className="flex size-full min-h-0 min-w-0 flex-col bg-background text-foreground">
      <div className="flex shrink-0 flex-col gap-2 border-b border-border/70 px-2.5 py-2">
        <InputGroup className="min-w-0">
          <InputGroupAddon>
            <SearchIcon aria-hidden className="size-3.5" />
          </InputGroupAddon>
          <InputGroupInput
            type="search"
            size="sm"
            value={query}
            maxLength={400}
            placeholder={searchLabel}
            aria-label={searchLabel}
            onChange={(event) => setQuery(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") setSubmitted(event.currentTarget.value.trim());
              if (event.key === "Escape" && query.length > 0) {
                event.preventDefault();
                setQuery("");
              }
            }}
          />
        </InputGroup>
        {searching && folder !== null && (
          <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
            <span className="shrink-0">
              <T>Only in</T>
            </span>
            <Button
              size="xs"
              variant="outline"
              className="min-w-0"
              aria-label={gt`Search the whole project`}
              onClick={() => setFolder(null)}
            >
              <span className="truncate font-mono">{folder}</span>
              <XIcon aria-hidden />
            </Button>
          </div>
        )}
        {(!searching || props.supportsGraph) && (
          <div className="flex items-center justify-between gap-2">
            <ToggleGroup
              aria-label={gt`Project knowledge view`}
              variant="segmented"
              value={[searching && !graph ? "results" : tab]}
              onValueChange={(value) => {
                const next = value[0];
                if (next === "results") setTab("folders");
                if (next === "folders" || next === "notes" || next === "graph") setTab(next);
              }}
            >
              {searching ? (
                <Toggle value="results">
                  <T>Results</T>
                </Toggle>
              ) : (
                <>
                  <Toggle value="folders">
                    <T>Folders</T>
                  </Toggle>
                  <Toggle value="notes">
                    <T>Notes</T>
                    {notes.data && notes.data.notes.length > 0 ? (
                      <span className="text-muted-foreground tabular-nums">
                        {notes.data.notes.length}
                      </span>
                    ) : null}
                  </Toggle>
                </>
              )}
              {props.supportsGraph && (
                <Toggle value="graph">
                  <T>Graph</T>
                </Toggle>
              )}
            </ToggleGroup>
            {!searching && tab === "notes" && editable ? (
              <Button
                size="xs"
                variant="outline"
                onClick={() => setDraft({ mode: "create", paths: [] })}
              >
                <PlusIcon aria-hidden />
                <T>Add note</T>
              </Button>
            ) : null}
          </div>
        )}
      </div>
      {graph ? (
        <ProjectKnowledgeGraph
          key={JSON.stringify([searchText, folder])}
          environmentId={environmentId}
          scope={scope}
          query={searchText}
          folder={searching ? folder : null}
          revision={revision}
          onOpenSource={props.onOpenSource}
          onAddContext={props.onAddContext}
          onAddNote={noteActions.onAddNote}
          onConnect={
            editable
              ? (terms, paths) =>
                  setDraft({
                    mode: "create",
                    paths,
                    initialText: terms.map((t) => "#" + t).join(" ") + " ",
                  })
              : undefined
          }
          onRefresh={changed}
        />
      ) : (
        <ScrollArea className="min-h-0 flex-1">
          {searching ? (
            <ProjectKnowledgeResults
              environmentId={environmentId}
              scope={scope}
              query={searchText}
              folder={folder}
              revision={revision}
              notesByKey={notesByKey}
              noteActions={noteActions}
              onNarrow={setFolder}
              onOpenSource={props.onOpenSource}
              onAddContext={props.onAddContext}
            />
          ) : tab === "folders" ? (
            <ProjectKnowledgeFolders
              environmentId={environmentId}
              scope={scope}
              revision={revision}
              onOpenSource={props.onOpenSource}
              onAddNote={noteActions.onAddNote}
            />
          ) : (
            <ProjectKnowledgeNotes
              notes={notes}
              writable={writable}
              canWrite={canWrite}
              noteActions={noteActions}
              onRetry={changed}
            />
          )}
        </ScrollArea>
      )}
      <ProjectKnowledgeNoteDialog
        environmentId={environmentId}
        scope={scope}
        draft={draft}
        existingKeys={notesByKey}
        onClose={() => setDraft(null)}
        onSaved={() => {
          setDraft(null);
          changed();
        }}
      />
      <ProjectKnowledgeDeleteNoteDialog
        environmentId={environmentId}
        scope={scope}
        note={deleting}
        onClose={() => setDeleting(null)}
        onDeleted={() => {
          setDeleting(null);
          changed();
        }}
      />
    </div>
  );
}
