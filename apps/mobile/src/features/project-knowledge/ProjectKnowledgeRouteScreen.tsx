import { knowledgeNeighbours } from "@t3tools/client-runtime/state/project-knowledge";
import { useAtomValue } from "@effect/atom-react";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  EnvironmentId,
  PROJECT_KNOWLEDGE_QUERY_MAX_CHARS,
  ProjectId,
  ThreadId,
  type ProjectKnowledgeFile,
  type ProjectKnowledgeNote,
  type ProjectKnowledgeScope,
} from "@t3tools/contracts";
import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { part, plural, useGT, useMessages } from "gt-react-native";
import { useRef, useState } from "react";
import { type TextInputInstance, View } from "react-native";

import {
  AndroidScreenScaffold,
  ScreenScaffoldScrollView,
} from "../../components/AndroidScreenScaffold";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { EmptyState } from "../../components/ui/EmptyState";
import { ErrorBanner } from "../../components/ui/ErrorBanner";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRow } from "../../components/ui/ListRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ListSection } from "../../components/ui/ListSection";
import { SearchField } from "../../components/ui/SearchField";
import { NativeStackScreenOptions } from "../../native/StackHeader";
import { projectKnowledgeEnvironment, projectKnowledgeQueries } from "../../state/projectKnowledge";
import { useDebouncedValue } from "../../state/queries";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { useRemoteEnvironmentRuntime } from "../../state/use-remote-environment-registry";
import {
  projectKnowledgeErrorText,
  projectKnowledgeFileTarget,
  projectKnowledgeName,
  resolveProjectKnowledgeAccess,
  type ProjectKnowledgeRouteParams,
} from "./projectKnowledge.logic";

const SEARCH_DEBOUNCE_MS = 250;

interface KnowledgeTarget {
  readonly environmentId: EnvironmentId;
  readonly threadId: string | undefined;
  readonly scope: ProjectKnowledgeScope;
  readonly path: string | undefined;
  readonly params: ProjectKnowledgeRouteParams;
}

/** Search, folders and notes of one project, as agents see them through project knowledge. */
export function ProjectKnowledgeRouteScreen(props: StaticScreenProps<ProjectKnowledgeRouteParams>) {
  const gt = useGT();
  const params = props.route.params;
  const environmentId = EnvironmentId.make(params.environmentId);
  const runtime = useRemoteEnvironmentRuntime(environmentId);
  const config = runtime?.serverConfig ?? null;
  const title = params.path ? projectKnowledgeName(params.path) : gt`Project knowledge`;
  const target: KnowledgeTarget = {
    environmentId,
    threadId: params.threadId,
    scope: {
      projectId: ProjectId.make(params.projectId),
      ...(params.threadId ? { threadId: ThreadId.make(params.threadId) } : {}),
    },
    path: params.path,
    params,
  };

  let content;
  if (runtime?.connectionState !== "connected" || config === null) {
    content = (
      <EmptyState
        title={gt`Not connected`}
        detail={gt`Connect to this environment to see its project knowledge.`}
        variant="plain"
      />
    );
  } else {
    const access = resolveProjectKnowledgeAccess(config);
    content =
      access === "unsupported" ? (
        <EmptyState
          title={gt`Update needed`}
          detail={gt`Update T3 Code on this environment to use project knowledge.`}
          variant="plain"
        />
      ) : access === "disabled" ? (
        <EmptyState
          title={gt`Project knowledge is off`}
          detail={gt`Turn on Project knowledge in Settings under Better T3 on this environment.`}
          variant="plain"
        />
      ) : (
        <ProjectKnowledgeContent
          target={target}
          supportsGraph={(config.environment.capabilities.projectKnowledgeVersion ?? 0) >= 2}
        />
      );
  }

  return (
    <AndroidScreenScaffold title={title} subtitle={params.path ?? null}>
      <NativeStackScreenOptions options={{ title }} />
      {content}
    </AndroidScreenScaffold>
  );
}

function ProjectKnowledgeContent(props: {
  readonly target: KnowledgeTarget;
  readonly supportsGraph: boolean;
}) {
  const [graph, setGraph] = useState(false);
  const gt = useGT();
  const inputRef = useRef<TextInputInstance>(null);
  const [query, setQuery] = useState("");
  const debouncedQuery = useDebouncedValue(
    query.trim().slice(0, PROJECT_KNOWLEDGE_QUERY_MAX_CHARS),
    SEARCH_DEBOUNCE_MS,
  );
  const searchLabel = props.target.path
    ? gt`Search this folder`
    : gt({ context: "placeholder, searches files and notes of a project" })`Search the project`;
  return (
    <ScreenScaffoldScrollView keyboardShouldPersistTaps="handled">
      <View className="flex-row">
        <SearchField
          autoFocus={false}
          inputRef={inputRef}
          accessibilityLabel={searchLabel}
          clearAccessibilityLabel={gt`Clear search`}
          placeholder={searchLabel}
          value={query}
          onChangeText={setQuery}
        />
      </View>
      {props.supportsGraph && (
        <ListSection>
          <ListActionRow
            icon={graph ? "arrow.left" : "arrow.triangle.branch"}
            label={graph ? gt`Back` : gt`Graph`}
            onPress={() => setGraph(!graph)}
          />
        </ListSection>
      )}
      {props.supportsGraph && graph ? (
        <KnowledgeConnections key={debouncedQuery} target={props.target} query={debouncedQuery} />
      ) : debouncedQuery.length > 0 ? (
        <SearchResults target={props.target} query={debouncedQuery} />
      ) : (
        <>
          <FolderListing target={props.target} />
          <NotesList target={props.target} />
        </>
      )}
    </ScreenScaffoldScrollView>
  );
}

function SearchResults(props: { readonly target: KnowledgeTarget; readonly query: string }) {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const { environmentId, scope, path } = props.target;
  const result = useEnvironmentQuery(
    projectKnowledgeQueries.find({
      environmentId,
      input: { scope, query: props.query, ...(path ? { path } : {}) },
    }),
  );
  const data = result.data;
  if (result.error !== null && data === null) {
    return (
      <EmptyState
        title={gt`Search failed`}
        detail={projectKnowledgeErrorText(result.failure, result.error, m)}
        actionLabel={gt`Try again`}
        onAction={result.refresh}
        variant="plain"
      />
    );
  }
  if (data === null) return <Loading />;
  if (data.files.length === 0 && data.notes.length === 0) {
    return (
      <EmptyState
        title={gt`Nothing found`}
        detail={gt`No files or notes match "${{ query: props.query }}". Try other words or a shorter search.`}
        variant="plain"
      />
    );
  }
  return (
    <>
      {data.notes.length > 0 ? (
        <ListSection title={gt`Notes`}>
          {data.notes.map((note) => (
            <NoteBody key={note.key} note={note} />
          ))}
        </ListSection>
      ) : null}
      {data.files.length > 0 ? (
        <ListSection
          title={gt`Files`}
          {...(data.truncated
            ? { footer: gt`The search stopped early, so more files may match.` }
            : {})}
        >
          {data.files.map((file) => (
            <FileRow key={file.path} target={props.target} file={file} />
          ))}
        </ListSection>
      ) : null}
      {data.areas.length > 0 ? (
        <ListSection title={gt`Folders`}>
          {data.areas.map((area) => (
            <ListRow
              key={area.path}
              icon="folder"
              label={area.path}
              detail={gt`${plural({ count: area.files }, { one: part`${{ count: area.files }} match`, other: part`${{ count: area.files }} matches` })}`}
              onPress={() =>
                navigation.dispatch(
                  StackActions.push("ProjectKnowledge", {
                    ...props.target.params,
                    path: area.path,
                  }),
                )
              }
            />
          ))}
        </ListSection>
      ) : null}
    </>
  );
}

function FileRow(props: { readonly target: KnowledgeTarget; readonly file: ProjectKnowledgeFile }) {
  const navigation = useNavigation();
  const { file } = props;
  const openTarget = projectKnowledgeFileTarget({
    environmentId: props.target.params.environmentId,
    threadId: props.target.threadId,
    path: file.path,
    ...(file.lines[0] === undefined ? {} : { line: file.lines[0].line }),
  });
  const meta =
    file.lines.length > 0 ? (
      <View className="gap-0.5">
        {file.lines.map((line) => (
          <Text
            key={line.line}
            textRole="footnote"
            className="font-mono text-foreground-muted"
            numberOfLines={1}
          >
            {`${line.line}  ${line.text.trim()}`}
          </Text>
        ))}
      </View>
    ) : undefined;
  const description = file.reasons.join(" · ") || undefined;
  return openTarget ? (
    <ListRow
      icon="doc.text"
      label={file.path}
      {...(description === undefined ? {} : { description })}
      meta={meta}
      onPress={() => navigation.dispatch(StackActions.push("ThreadFile", openTarget))}
    />
  ) : (
    <View className="bg-grouped-card">
      <ListRowLayout
        icon="doc.text"
        label={file.path}
        {...(description === undefined ? {} : { description })}
        meta={meta}
      />
    </View>
  );
}

function FolderListing(props: { readonly target: KnowledgeTarget }) {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const { environmentId, scope, path } = props.target;
  const result = useEnvironmentQuery(
    projectKnowledgeQueries.map({
      environmentId,
      input: { scope, depth: 1, ...(path ? { path } : {}) },
    }),
  );
  const data = result.data;
  if (result.error !== null && data === null) {
    return (
      <ErrorBanner
        message={projectKnowledgeErrorText(
          result.failure,
          gt`The folders could not be loaded. ${{ error: result.error }}`,
          m,
        )}
      />
    );
  }
  if (data === null) return <Loading />;
  const folders = data.entries.filter((entry) => entry.depth === 1);
  if (folders.length === 0 && data.files.length === 0) {
    return (
      <EmptyState title={gt`Empty folder`} detail={gt`This folder has no files.`} variant="plain" />
    );
  }
  return (
    <>
      {folders.length > 0 ? (
        <ListSection
          title={gt`Folders`}
          {...(data.truncated ? { footer: gt`Only the largest folders are shown.` } : {})}
        >
          {folders.map((entry) => {
            const files = gt`${plural({ count: entry.files }, { one: part`${{ count: entry.files }} file`, other: part`${{ count: entry.files }} files` })}`;
            return (
              <ListRow
                key={entry.path}
                icon="folder"
                label={projectKnowledgeName(entry.path)}
                description={entry.packageName ? `${entry.packageName} · ${files}` : files}
                {...(entry.noteKeys.length > 0
                  ? {
                      detail: gt`${plural({ count: entry.noteKeys.length }, { one: part`${{ count: entry.noteKeys.length }} note`, other: part`${{ count: entry.noteKeys.length }} notes` })}`,
                    }
                  : {})}
                onPress={() =>
                  navigation.dispatch(
                    StackActions.push("ProjectKnowledge", {
                      ...props.target.params,
                      path: entry.path,
                    }),
                  )
                }
              />
            );
          })}
        </ListSection>
      ) : null}
      {data.files.length > 0 ? (
        <ListSection title={gt`Files`}>
          {data.files.map((file) => (
            <FileRow
              key={file}
              target={props.target}
              file={{ path: file, reasons: [], lines: [] }}
            />
          ))}
        </ListSection>
      ) : null}
    </>
  );
}

function NotesList(props: { readonly target: KnowledgeTarget }) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId, scope, path } = props.target;
  const result = useEnvironmentQuery(
    projectKnowledgeQueries.notes({ environmentId, input: { scope } }),
  );
  const canOperate = useAtomValue(
    projectKnowledgeEnvironment.deleteNote.permissionAtom(environmentId),
  );
  const deleteNote = useAtomCommand(projectKnowledgeEnvironment.deleteNote, {
    reportFailure: false,
  });
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const data = result.data;
  if (result.error !== null && data === null) {
    return (
      <ErrorBanner
        message={projectKnowledgeErrorText(
          result.failure,
          gt`The notes could not be loaded. ${{ error: result.error }}`,
          m,
        )}
      />
    );
  }
  if (data === null) return null;
  const notes = path
    ? data.notes.filter((note) =>
        note.paths.some((notePath) => notePath === path || notePath.startsWith(`${path}/`)),
      )
    : data.notes;
  const canDelete = data.writable && canOperate;
  const confirmDelete = (note: ProjectKnowledgeNote) =>
    Dialog.confirm({
      title: gt`Delete the note ${{ key: note.key }}?`,
      message: gt`Agents no longer see this note. The files it points to stay.`,
      confirmText: gt({ context: "verb, deletes a note" })`Delete`,
      destructive: true,
      onConfirm: () => {
        setError(null);
        setDeleting(note.key);
        void deleteNote({ environmentId, input: { scope, key: note.key } }).then((outcome) => {
          setDeleting(null);
          if (outcome._tag === "Failure") {
            setError(
              projectKnowledgeErrorText(
                squashAtomCommandFailure(outcome),
                gt`The note could not be deleted.`,
                m,
              ),
            );
          } else result.refresh();
        });
      },
    });
  const footer = !data.writable
    ? gt`Project memory is off for this project, so notes cannot be changed.`
    : !canOperate
      ? gt`You can read notes on this environment but not change them.`
      : undefined;
  return (
    <View className="gap-3">
      <Text textRole="footnote" className="px-2 font-t3-medium text-foreground-muted">
        {gt`Notes`}
      </Text>
      {error ? <ErrorBanner message={error} /> : null}
      {notes.length === 0 ? (
        <Text textRole="footnote" className="px-2 text-foreground-muted">
          {path
            ? gt`No notes point into this folder.`
            : gt`No notes yet. Agents save a note here when they find out where something lives.`}
        </Text>
      ) : (
        notes.map((note) => (
          <ListSection key={note.key}>
            <NoteBody note={note} />
            {canDelete ? (
              <ListActionRow
                icon="trash"
                label={gt({ context: "verb, deletes a note" })`Delete`}
                tone="danger"
                loading={deleting === note.key}
                onPress={() => confirmDelete(note)}
              />
            ) : null}
          </ListSection>
        ))
      )}
      {footer ? (
        <Text textRole="footnote" className="px-2 text-foreground-muted">
          {footer}
        </Text>
      ) : null}
    </View>
  );
}

function NoteBody(props: { readonly note: ProjectKnowledgeNote }) {
  const gt = useGT();
  const missing = new Set(props.note.missingPaths);
  return (
    <View className="gap-1.5 bg-grouped-card px-4 py-3">
      <Text textRole="footnote" className="font-t3-medium text-foreground-muted">
        {props.note.key}
      </Text>
      <Text textRole="body" className="text-foreground" selectable>
        {props.note.text}
      </Text>
      {props.note.paths.map((notePath) => (
        <Text
          key={notePath}
          textRole="footnote"
          className={
            missing.has(notePath)
              ? "font-mono text-danger-foreground"
              : "font-mono text-foreground-muted"
          }
          selectable
        >
          {missing.has(notePath) ? gt`${{ path: notePath }} (missing)` : notePath}
        </Text>
      ))}
    </View>
  );
}

function Loading() {
  return (
    <View className="items-center py-8">
      <AppActivityIndicator />
    </View>
  );
}

function KnowledgeConnections({ target, query }: { target: KnowledgeTarget; query: string }) {
  const gt = useGT();
  const m = useMessages();
  const [id, setId] = useState("");
  const [focus, setFocus] = useState("");
  const result = useEnvironmentQuery(
    projectKnowledgeQueries.graph({
      environmentId: target.environmentId,
      input: {
        scope: target.scope,
        ...(target.path ? { path: target.path } : {}),
        ...(focus ? { file: focus } : query ? { query } : {}),
      },
    }),
  );
  const data = result.data;
  if (!data)
    return result.error ? (
      <ErrorBanner message={projectKnowledgeErrorText(result.failure, result.error, m)} />
    ) : (
      <Loading />
    );
  const selected = data.nodes.find((node) => node.id === id) ?? data.nodes[0];
  const neighbours = selected ? knowledgeNeighbours(data, selected.id) : [];
  return (
    <>
      <ListSection
        title={selected?.label ?? gt`Nothing found`}
        {...(data.truncated
          ? { footer: gt`Showing a selection. Search to narrow the graph.` }
          : {})}
      >
        {focus && (
          <ListActionRow
            icon="arrow.left"
            label={gt`Back`}
            onPress={() => {
              setFocus("");
              setId("");
            }}
          />
        )}
        {selected?.path && (
          <FileRow target={target} file={{ path: selected.path, reasons: [], lines: [] }} />
        )}
        {selected?.path && selected.path !== focus && (
          <ListActionRow
            icon="arrow.triangle.branch"
            label={gt`Explore file`}
            onPress={() => setFocus(selected.path!)}
          />
        )}
        {neighbours.map(({ other, edge, incoming }) => (
          <ListRow
            key={other.id + edge.source}
            icon={other.path ? "doc.text" : "link"}
            label={other.path ?? "#" + other.label}
            description={[incoming ? "←" : "→", edge.evidence, edge.line ? `L${edge.line}` : null]
              .filter(Boolean)
              .join(" ")}
            onPress={() => setId(other.id)}
          />
        ))}
        <ListActionRow label={gt`Refresh`} icon="arrow.clockwise" onPress={result.refresh} />
      </ListSection>
      <ListSection title={gt`Keywords`}>
        {data.nodes
          .filter((n) => !n.path)
          .map((node) => (
            <ListActionRow
              key={node.id}
              icon="link"
              label={"#" + node.label}
              onPress={() => setId(node.id)}
            />
          ))}
      </ListSection>
      <ListSection title={gt`Files`}>
        {data.nodes
          .filter((n) => n.path)
          .map((node) => (
            <ListActionRow
              key={node.id}
              icon="doc.text"
              label={node.path!}
              onPress={() => setId(node.id)}
            />
          ))}
      </ListSection>
    </>
  );
}
