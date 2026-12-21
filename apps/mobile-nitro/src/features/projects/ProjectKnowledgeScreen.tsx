import { knowledgeNeighbours } from "@t3tools/client-runtime/state/project-knowledge";
import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  PROJECT_KNOWLEDGE_QUERY_MAX_CHARS,
  ProjectKnowledgeFailureReason,
  resolveBetterT3FeatureFlag,
  type ProjectKnowledgeFile,
  type ProjectKnowledgeNote,
  type ProjectKnowledgeScope,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import * as Schema from "effect/Schema";
import { msg, part, plural } from "gt-i18n";
import { useState } from "react";
import { useNavigation, useRoute, type StackNavigationProp } from "nitro-ui-navigation";

import { type MessageResolver, useMessages } from "../../i18n/messages.ts";
import type { DetailRoutes } from "../../routes.ts";
import { environmentPresentations } from "../../state/environments.ts";
import {
  projectKnowledgeEnvironment,
  projectKnowledgeQueries,
} from "../../state/projectKnowledge.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { GroupedRow, GroupedSection } from "../../ui/Grouped.tsx";
import { NavigationBar } from "../../ui/NavigationBar.tsx";
import {
  ActionRow,
  ConfirmRow,
  FieldRow,
  Note,
  SettingsPage,
  TextBlock,
} from "../settings/controls.tsx";

type Target = DetailRoutes["ProjectKnowledge"];
type Navigation = StackNavigationProp<DetailRoutes>;

const isFailureReason = Schema.is(ProjectKnowledgeFailureReason);

function failureText(failure: unknown, fallback: string, m: MessageResolver): string {
  const reason =
    typeof failure === "object" &&
    failure !== null &&
    "_tag" in failure &&
    failure._tag === "ProjectKnowledgeError" &&
    "reason" in failure &&
    isFailureReason(failure.reason)
      ? failure.reason
      : null;
  switch (reason) {
    case "disabled":
      return m(msg("Project knowledge is switched off on this environment."));
    case "workspace_unavailable":
      return m(msg("This project's folder is not available on the environment right now."));
    case "invalid_path":
      return m(msg("This folder is outside the project."));
    case "write_forbidden":
      return m(msg("You are not allowed to change notes on this environment."));
    case "search_failed":
      return m(msg("The search did not finish. Try again."));
    case "workspace_too_broad":
      return m(
        msg(
          "Project knowledge cannot search a home folder or the root of a drive. Add a project for a folder inside it.",
        ),
      );
    case null:
      return fallback;
  }
}

function resultFailure<A, E>(result: AsyncResult.AsyncResult<A, E>): unknown {
  return result._tag === "Failure" ? Cause.squash(result.cause) : null;
}

const fileName = (path: string) => path.slice(path.lastIndexOf("/") + 1) || path;

/** Search, folders and notes of one project, as agents see them through project knowledge. */
export function ProjectKnowledgeScreen() {
  const target = useRoute().params as Target;
  const m = useMessages();
  const presentation = useAtomValue(environmentPresentations.presentationsAtom).get(
    target.environmentId,
  );
  const config = presentation?.serverConfig ?? null;
  const title = target.path ? fileName(target.path) : m(msg("Project knowledge"));
  const note =
    presentation?.connection.phase !== "connected" || config === null
      ? m(msg("Connect to this environment to see its project knowledge."))
      : config.environment.capabilities.projectKnowledgeVersion === undefined
        ? m(msg("Update T3 Code on this environment to use project knowledge."))
        : !resolveBetterT3FeatureFlag(config.settings.betterT3Environment, "knowledge.graph")
          ? m(msg("Turn on Project knowledge in Settings under Better T3 on this environment."))
          : null;
  return (
    <>
      <NavigationBar
        title={{
          text: title,
          ...(target.path
            ? { subtitle: target.path }
            : config
              ? { subtitle: config.environment.label }
              : {}),
        }}
      />
      {note === null ? (
        <Content
          key={JSON.stringify(target)}
          target={target}
          supportsGraph={(config?.environment.capabilities.projectKnowledgeVersion ?? 0) >= 2}
        />
      ) : (
        <SettingsPage>
          <Note>{note}</Note>
        </SettingsPage>
      )}
    </>
  );
}

function Content(props: { readonly target: Target; readonly supportsGraph: boolean }) {
  const [graph, setGraph] = useState(false);
  const m = useMessages();
  const [text, setText] = useState("");
  const [query, setQuery] = useState("");
  const scope: ProjectKnowledgeScope = {
    projectId: props.target.projectId,
    ...(props.target.threadId ? { threadId: props.target.threadId } : {}),
  };
  const search = () => setQuery(text.trim().slice(0, PROJECT_KNOWLEDGE_QUERY_MAX_CHARS));
  return (
    <SettingsPage>
      <GroupedSection>
        <FieldRow
          placeholder={
            props.target.path
              ? m(msg("Search this folder"))
              : m(
                  msg({
                    context: "placeholder, searches files and notes of a project",
                  })`Search the project`,
                )
          }
          defaultValue={text}
          onChange={setText}
        />
        <ActionRow icon="magnifyingglass" title={m(msg("Search"))} onPress={search} />
        {props.supportsGraph && (
          <ActionRow
            icon={graph ? "arrow.left" : "arrow.triangle.branch"}
            title={graph ? m(msg("Back")) : m(msg("Graph"))}
            onPress={() => {
              if (!graph) search();
              setGraph(!graph);
            }}
          />
        )}
        {query ? (
          <ActionRow icon="xmark" title={m(msg("Clear search"))} onPress={() => setQuery("")} />
        ) : null}
      </GroupedSection>
      {props.supportsGraph && graph ? (
        <KnowledgeConnections key={query} target={props.target} scope={scope} query={query} />
      ) : query ? (
        <SearchResults target={props.target} scope={scope} query={query} />
      ) : (
        <>
          <Folders target={props.target} scope={scope} />
          <Notes target={props.target} scope={scope} />
        </>
      )}
    </SettingsPage>
  );
}

interface SectionProps {
  readonly target: Target;
  readonly scope: ProjectKnowledgeScope;
}

function SearchResults(props: SectionProps & { readonly query: string }) {
  const m = useMessages();
  const navigation = useNavigation<Navigation>();
  const { environmentId, path } = props.target;
  const atom = projectKnowledgeQueries.find({
    environmentId,
    input: { scope: props.scope, query: props.query, ...(path ? { path } : {}) },
  });
  const result = useAtomValue(atom);
  const refresh = useAtomRefresh(atom);
  const data = AsyncResult.getOrElse(result, () => null);
  if (data === null) {
    return result._tag === "Failure" ? (
      <GroupedSection title={m(msg("Search failed"))}>
        <TextBlock
          tone="danger"
          lines={[failureText(resultFailure(result), m(msg("An error occurred.")), m)]}
        />
        <ActionRow icon="arrow.clockwise" title={m(msg("Try again"))} onPress={refresh} />
      </GroupedSection>
    ) : (
      <Note>{m(msg("Searching…"))}</Note>
    );
  }
  if (data.files.length === 0 && data.notes.length === 0) {
    const query = props.query;
    return (
      <Note>
        {m(msg`No files or notes match "${{ query }}". Try other words or a shorter search.`)}
      </Note>
    );
  }
  return (
    <>
      {data.notes.length > 0 ? (
        <GroupedSection title={m(msg("Notes"))}>
          {data.notes.map((note) => (
            <NoteBlock key={note.key} note={note} />
          ))}
        </GroupedSection>
      ) : null}
      {data.files.length > 0 ? (
        <GroupedSection
          title={m(msg("Files"))}
          {...(data.truncated
            ? { footer: m(msg("The search stopped early, so more files may match.")) }
            : {})}
        >
          {data.files.map((file) => (
            <FileRow key={file.path} target={props.target} file={file} />
          ))}
        </GroupedSection>
      ) : null}
      {data.areas.length > 0 ? (
        <GroupedSection title={m(msg("Folders"))}>
          {data.areas.map((area) => {
            const count = area.files;
            return (
              <GroupedRow
                key={area.path}
                icon="folder"
                title={area.path}
                detail={m(
                  msg`${plural({ count }, { one: part`${{ count }} match`, other: part`${{ count }} matches` })}`,
                )}
                chevron
                onPress={() =>
                  navigation.push("ProjectKnowledge", { ...props.target, path: area.path })
                }
              />
            );
          })}
        </GroupedSection>
      ) : null}
    </>
  );
}

function FileRow(props: { readonly target: Target; readonly file: ProjectKnowledgeFile }) {
  const navigation = useNavigation<Navigation>();
  const { file, target } = props;
  const threadId = target.threadId;
  const subtitle = [
    file.reasons.join(" · "),
    ...file.lines.map((line) => `${line.line}  ${line.text.trim()}`),
  ]
    .filter(Boolean)
    .join("\n");
  return (
    <GroupedRow
      icon="doc.text"
      title={file.path}
      {...(subtitle ? { subtitle } : {})}
      {...(threadId
        ? {
            chevron: true,
            onPress: () =>
              navigation.push("ThreadFile", {
                environmentId: target.environmentId,
                threadId,
                path: file.path,
                ...(file.lines[0] ? { line: file.lines[0].line } : {}),
              }),
          }
        : {})}
    />
  );
}

function Folders(props: SectionProps) {
  const m = useMessages();
  const navigation = useNavigation<Navigation>();
  const { environmentId, path } = props.target;
  const result = useAtomValue(
    projectKnowledgeQueries.map({
      environmentId,
      input: { scope: props.scope, depth: 1, ...(path ? { path } : {}) },
    }),
  );
  const data = AsyncResult.getOrElse(result, () => null);
  if (data === null) {
    return result._tag === "Failure" ? (
      <Note tone="danger">
        {failureText(resultFailure(result), m(msg("The folders could not be loaded.")), m)}
      </Note>
    ) : (
      <Note>{m(msg("Loading…"))}</Note>
    );
  }
  const folders = data.entries.filter((entry) => entry.depth === 1);
  if (folders.length === 0 && data.files.length === 0) {
    return <Note>{m(msg("This folder has no files."))}</Note>;
  }
  return (
    <>
      {folders.length > 0 ? (
        <GroupedSection
          title={m(msg("Folders"))}
          {...(data.truncated ? { footer: m(msg("Only the largest folders are shown.")) } : {})}
        >
          {folders.map((entry) => {
            const count = entry.files;
            const files = m(
              msg`${plural({ count }, { one: part`${{ count }} file`, other: part`${{ count }} files` })}`,
            );
            const notes = entry.noteKeys.length;
            return (
              <GroupedRow
                key={entry.path}
                icon="folder"
                title={fileName(entry.path)}
                subtitle={entry.packageName ? `${entry.packageName} · ${files}` : files}
                {...(notes > 0
                  ? {
                      detail: m(
                        msg`${plural({ count: notes }, { one: part`${{ count: notes }} note`, other: part`${{ count: notes }} notes` })}`,
                      ),
                    }
                  : {})}
                chevron
                onPress={() =>
                  navigation.push("ProjectKnowledge", { ...props.target, path: entry.path })
                }
              />
            );
          })}
        </GroupedSection>
      ) : null}
      {data.files.length > 0 ? (
        <GroupedSection title={m(msg("Files"))}>
          {data.files.map((file) => (
            <FileRow
              key={file}
              target={props.target}
              file={{ path: file, reasons: [], lines: [] }}
            />
          ))}
        </GroupedSection>
      ) : null}
    </>
  );
}

function Notes(props: SectionProps) {
  const m = useMessages();
  const { environmentId, path } = props.target;
  const atom = projectKnowledgeQueries.notes({ environmentId, input: { scope: props.scope } });
  const result = useAtomValue(atom);
  const refresh = useAtomRefresh(atom);
  const canOperate = useAtomValue(
    projectKnowledgeEnvironment.deleteNote.permissionAtom(environmentId),
  );
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const data = AsyncResult.getOrElse(result, () => null);
  if (data === null) {
    return result._tag === "Failure" ? (
      <Note tone="danger">
        {failureText(resultFailure(result), m(msg("The notes could not be loaded.")), m)}
      </Note>
    ) : null;
  }
  const notes = path
    ? data.notes.filter((note) =>
        note.paths.some((notePath) => notePath === path || notePath.startsWith(`${path}/`)),
      )
    : data.notes;
  const canDelete = data.writable && canOperate;
  const remove = (note: ProjectKnowledgeNote) => {
    setError(null);
    setDeleting(note.key);
    void runAtomCommand(appAtomRegistry, projectKnowledgeEnvironment.deleteNote, {
      environmentId,
      input: { scope: props.scope, key: note.key },
    }).then((outcome) => {
      setDeleting(null);
      if (outcome._tag === "Failure") {
        setError(
          failureText(
            squashAtomCommandFailure(outcome),
            m(msg("The note could not be deleted.")),
            m,
          ),
        );
      } else refresh();
    });
  };
  const footer = !data.writable
    ? m(msg("Project memory is off for this project, so notes cannot be changed."))
    : !canOperate
      ? m(msg("You can read notes on this environment but not change them."))
      : undefined;
  return (
    <GroupedSection title={m(msg("Notes"))} {...(footer ? { footer } : {})}>
      {error ? <TextBlock tone="danger" lines={[error]} /> : null}
      {notes.length === 0 ? (
        <TextBlock
          lines={[
            path
              ? m(msg("No notes point into this folder."))
              : m(
                  msg(
                    "No notes yet. Agents save a note here when they find out where something lives.",
                  ),
                ),
          ]}
        />
      ) : null}
      {notes.flatMap((note) => [
        <NoteBlock key={note.key} note={note} />,
        ...(canDelete
          ? [
              <ConfirmRow
                key={`${note.key}:delete`}
                icon="trash"
                title={m(msg({ context: "verb, deletes a note" })`Delete`)}
                confirmTitle={m(msg`Delete the note ${{ key: note.key }}?`)}
                destructive
                disabled={deleting === note.key}
                onConfirm={() => remove(note)}
              />,
            ]
          : []),
      ])}
    </GroupedSection>
  );
}

function NoteBlock(props: { readonly note: ProjectKnowledgeNote }) {
  const m = useMessages();
  const missing = new Set(props.note.missingPaths);
  return (
    <TextBlock
      title={props.note.key}
      lines={[
        props.note.text,
        ...props.note.paths.map((notePath) =>
          missing.has(notePath) ? m(msg`${{ path: notePath }} (missing)`) : notePath,
        ),
      ]}
    />
  );
}

function KnowledgeConnections({ target, scope, query }: SectionProps & { query: string }) {
  const m = useMessages();
  const [id, setId] = useState("");
  const [focus, setFocus] = useState("");
  const atom = projectKnowledgeQueries.graph({
    environmentId: target.environmentId,
    input: {
      scope,
      ...(target.path ? { path: target.path } : {}),
      ...(focus ? { file: focus } : query ? { query } : {}),
    },
  });
  const result = useAtomValue(atom);
  const refresh = useAtomRefresh(atom);
  const data = AsyncResult.getOrElse(result, () => null);
  if (!data)
    return result._tag === "Failure" ? (
      <Note tone="danger">{failureText(resultFailure(result), m(msg("Search failed")), m)}</Note>
    ) : (
      <Note>{m(msg("Searching…"))}</Note>
    );
  const selected = data.nodes.find((node) => node.id === id) ?? data.nodes[0];
  const neighbours = selected ? knowledgeNeighbours(data, selected.id) : [];
  return (
    <>
      <GroupedSection title={selected?.label ?? m(msg("Nothing found"))}>
        {focus && (
          <ActionRow
            icon="arrow.left"
            title={m(msg("Back"))}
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
          <ActionRow
            icon="arrow.triangle.branch"
            title={m(msg("Explore file"))}
            onPress={() => setFocus(selected.path!)}
          />
        )}
        {neighbours.map(({ other, edge, incoming }) => (
          <GroupedRow
            key={other.id + edge.source}
            icon={other.path ? "doc.text" : "link"}
            title={other.path ?? "#" + other.label}
            subtitle={[incoming ? "←" : "→", edge.evidence, edge.line ? `L${edge.line}` : null]
              .filter(Boolean)
              .join(" ")}
            chevron
            onPress={() => setId(other.id)}
          />
        ))}
        <ActionRow title={m(msg("Refresh"))} icon="arrow.clockwise" onPress={refresh} />
      </GroupedSection>
      {data.truncated && <Note>{m(msg("Showing a selection. Search to narrow the graph."))}</Note>}
      <GroupedSection title={m(msg("Keywords"))}>
        {data.nodes
          .filter((n) => !n.path)
          .map((node) => (
            <ActionRow
              key={node.id}
              icon="link"
              title={"#" + node.label}
              onPress={() => setId(node.id)}
            />
          ))}
      </GroupedSection>
      <GroupedSection title={m(msg("Files"))}>
        {data.nodes
          .filter((n) => n.path)
          .map((node) => (
            <ActionRow
              key={node.id}
              icon="doc.text"
              title={node.path!}
              onPress={() => setId(node.id)}
            />
          ))}
      </GroupedSection>
    </>
  );
}
