import { useAtomValue } from "@effect/atom-react";
import {
  createMobileGraphBrowser,
  deriveProjectIndexActions,
  filterMobileGraph,
  mobileGraphActions,
  mobileGraphCitation,
  mobileGraphDiagnostics,
  mobileGraphDraft,
  mobileGraphTask,
  mobileGraphFilterOptions,
  mobileGraphFilters,
  mobileGraphPerspectives,
  mobileIntelligenceFields,
  mobileIntelligenceModelOptions,
  mobileIntelligenceModels,
  mobileIntelligenceToggles,
  mobileSettingPatch,
  mobileSettingValue,
  type MobileGraphFilter,
  type MobileGraphPerspective,
  type ProjectIndexController,
} from "@t3tools/client-runtime/project-indexing";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  type ProjectIndexStatusV1,
  type ProjectIntelligenceNode,
  type ServerConfig,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { msg } from "gt-i18n";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useNavigation, useRoute, type StackNavigationProp } from "nitro-ui-navigation";

import { useMessages } from "../../i18n/messages.ts";
import type { DetailRoutes } from "../../routes.ts";
import { readComposerDraft, waitForComposerDraftsLoaded } from "../../state/composerDrafts.ts";
import { nitroProjectIndex } from "../../state/projectIndex.ts";
import { serverEnvironment, useEnvironmentScope } from "../../state/server.ts";
import { environmentProjects, environmentThreadDetails } from "../../state/threads.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { projectEnvironment } from "../../state/projects.ts";
import { GroupedRow, GroupedSection } from "../../ui/Grouped.tsx";
import { NavigationBar } from "../../ui/NavigationBar.tsx";
import { chooseOption, prompt, showAlert } from "../../ui/uikit.ts";
import {
  ActionRow,
  ConfirmRow,
  FieldRow,
  Note,
  SettingsPage,
  TextBlock,
  ToggleRow,
} from "../settings/controls.tsx";
import { queueComposerDraft } from "../thread/Composer.tsx";

type Target = DetailRoutes["ProjectKnowledge"];
type Props = { target: Target; config: ServerConfig; disabled: boolean };
type ContentProps = Props & { status: ProjectIndexStatusV1; controller: ProjectIndexController };

export function ProjectKnowledgeScreen() {
  const target = useRoute().params as Target;
  const config = useAtomValue(serverEnvironment.configValueAtom(target.environmentId));
  const read = useEnvironmentScope(target.environmentId, AuthOrchestrationReadScope);
  const write = useEnvironmentScope(target.environmentId, AuthOrchestrationOperateScope);
  const m = useMessages();
  if (!config || !read || (config.environment.capabilities.projectIndexingVersion ?? 0) < 4)
    return (
      <SettingsPage>
        <Note>
          {!config
            ? m(msg("Loading…"))
            : !read
              ? m(msg("Access denied"))
              : m(msg("Update the server"))}
        </Note>
      </SettingsPage>
    );
  return <Scoped key={JSON.stringify(target)} target={target} config={config} disabled={!write} />;
}

function Scoped(props: Props) {
  const m = useMessages();
  const { environmentId, projectId, threadId } = props.target;
  const controller = useMemo(
    () => nitroProjectIndex(environmentId, { projectId, ...(threadId ? { threadId } : {}) }),
    [environmentId, projectId, threadId],
  );
  const state = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    controller.getSnapshot,
  );
  const status = state.status;
  return (
    <>
      <NavigationBar
        title={{ text: m(msg("Knowledge graph")), subtitle: props.config.environment.label }}
      />
      <SettingsPage>
        {state.error ? <Note tone="danger">{state.error}</Note> : null}
        {status ? (
          <Content
            key={status.scope.workspaceFingerprint}
            {...props}
            status={status}
            controller={controller}
            disabled={props.disabled || state.pendingAction !== null}
          />
        ) : (
          <GroupedSection>
            <ActionRow
              icon="arrow.clockwise"
              title={m(msg("Retry"))}
              busy={state.loading}
              busyTitle={m(msg("Loading…"))}
              onPress={() => void controller.refresh().catch(() => undefined)}
            />
          </GroupedSection>
        )}
      </SettingsPage>
    </>
  );
}

function Content(props: ContentProps) {
  const m = useMessages();
  const { controller, status, target, disabled } = props;
  const settings = status.settings;
  const actions = deriveProjectIndexActions(status);
  const full = settings.enabled && status.defaults?.enabled !== false;
  const [expanded, setExpanded] = useState(false);
  const update = (patch: Parameters<typeof controller.updateSettings>[0]) => {
    if (!disabled) void controller.updateSettings(patch).catch(() => undefined);
  };
  return (
    <>
      <GroupedSection title={m(msg("Project indexing"))}>
        <ToggleRow
          title={m(msg("Full indexing"))}
          value={settings.enabled}
          disabled={disabled}
          onChange={(enabled) => update({ enabled })}
        />
        <ToggleRow
          title={m(msg("Lightweight graph"))}
          value={settings.lightweightEnabled ?? true}
          disabled={disabled}
          onChange={(lightweightEnabled) => update({ lightweightEnabled })}
        />
        <TextBlock lines={[status.state, status.lastError, status.updatedAt]} />
        {actions.canStart ? (
          <ActionRow
            icon="arrow.clockwise"
            title={actions.canRebuild ? m(msg("Reindex")) : m(msg("Index project"))}
            disabled={disabled}
            onPress={() => void controller.start(actions.canRebuild).catch(() => undefined)}
          />
        ) : null}
        {actions.canPause || actions.canResume ? (
          <ActionRow
            icon={actions.canPause ? "pause" : "play"}
            title={actions.canPause ? m(msg("Pause")) : m(msg("Resume"))}
            disabled={disabled}
            onPress={() =>
              void controller.control(actions.canPause ? "pause" : "resume").catch(() => undefined)
            }
          />
        ) : null}
        {actions.canCancel ? (
          <ActionRow
            icon="xmark"
            title={m(msg("Cancel"))}
            disabled={disabled}
            onPress={() => void controller.control("cancel").catch(() => undefined)}
          />
        ) : null}
        <ActionRow
          icon="gearshape"
          title={expanded ? m(msg("Hide settings")) : m(msg("Show settings"))}
          onPress={() => setExpanded(!expanded)}
        />
      </GroupedSection>
      {expanded ? (
        <GroupedSection title={m(msg("Project intelligence"))}>
          <TextBlock
            lines={[
              m(
                msg(
                  "Enhanced indexing sends selected source excerpts to the configured models. Set a monthly token limit first. Metered providers also need a USD limit.",
                ),
              ),
            ]}
          />
          {(Object.keys(mobileIntelligenceToggles) as (keyof typeof mobileIntelligenceToggles)[])
            .filter((key) => key !== "lightweightEnabled")
            .map((key) => (
              <ToggleRow
                key={key}
                title={m(mobileIntelligenceToggles[key])}
                value={settings[key] ?? key !== "enhanced"}
                disabled={
                  disabled ||
                  (key === "enhanced" && !settings.enhanced && (!full || !settings.monthlyTokens))
                }
                onChange={(value) => update({ [key]: value })}
              />
            ))}
          <GroupedRow
            title={m(msg("Background priority"))}
            detail={settings.priority ?? "normal"}
            disabled={disabled}
            onPress={async () => {
              const options = ["low", "normal", "high"] as const;
              const index = await chooseOption(
                m(msg("Background priority")),
                options.map((value) => ({
                  title:
                    value === "low"
                      ? m(msg("Low"))
                      : value === "high"
                        ? m(msg("High"))
                        : m(msg("Normal")),
                  selected: value === (settings.priority ?? "normal"),
                })),
              );
              const priority = options[index];
              if (priority) update({ priority });
            }}
          />
          {(Object.keys(mobileIntelligenceFields) as (keyof typeof mobileIntelligenceFields)[]).map(
            (key) => {
              const title = m(mobileIntelligenceFields[key]);
              const value = mobileSettingValue(settings, key);
              return (
                <GroupedRow
                  key={key}
                  title={title}
                  detail={value}
                  disabled={disabled}
                  onPress={async () => {
                    const next = await prompt({
                      title,
                      initialValue: value,
                      confirmText: m(msg("Save")),
                    });
                    if (next === undefined || value === next) return;
                    const patch = mobileSettingPatch(key, next);
                    if (patch) update(patch);
                    else void showAlert(title, m(msg("Invalid value")));
                  }}
                />
              );
            },
          )}
          {(Object.keys(mobileIntelligenceModels) as (keyof typeof mobileIntelligenceModels)[]).map(
            (key) => {
              const title = m(mobileIntelligenceModels[key]);
              const options = mobileIntelligenceModelOptions(props.config, key, m);
              const selected = settings[key];
              return (
                <GroupedRow
                  key={key}
                  title={title}
                  detail={
                    selected ? selected.instanceId + " · " + selected.model : options[0]!.label
                  }
                  disabled={disabled}
                  onPress={async () => {
                    const index = await chooseOption(
                      title,
                      options.map((option) => ({
                        title: option.label,
                        selected:
                          option.value?.model === selected?.model &&
                          option.value?.instanceId === selected?.instanceId,
                      })),
                    );
                    const option = options[index];
                    if (option) update({ [key]: option.value });
                  }}
                />
              );
            },
          )}
          {actions.canClear ? (
            <ConfirmRow
              icon="trash"
              title={m(msg("Clear index"))}
              confirmTitle={m(msg("Clear index"))}
              destructive
              disabled={disabled}
              onConfirm={() => void controller.control("clear").catch(() => undefined)}
            />
          ) : null}
        </GroupedSection>
      ) : null}
      {full || settings.lightweightEnabled !== false ? (
        <Explorer target={target} controller={controller} status={status} disabled={disabled} />
      ) : null}
    </>
  );
}

function ProjectSource({
  target,
  node,
}: {
  target: Target;
  node: ProjectIntelligenceNode & { path: string };
}) {
  const project = useAtomValue(
    environmentProjects.projectAtom({
      environmentId: target.environmentId,
      projectId: target.projectId,
    }),
  );
  if (!project) return null;
  return <SourceLines target={target} node={node} cwd={project.workspaceRoot} />;
}
function SourceLines({
  target,
  node,
  cwd,
}: {
  target: Target;
  node: ProjectIntelligenceNode & { path: string };
  cwd: string;
}) {
  const m = useMessages();
  const file = useAtomValue(
    projectEnvironment.readFile({
      environmentId: target.environmentId,
      input: { cwd, relativePath: node.path },
    }),
  );
  const contents = AsyncResult.getOrElse(file, () => null);
  const start = Math.max(0, (node.line ?? 1) - 3);
  const lines = contents?.contents
    .split("\n")
    .slice(start, start + 12)
    .map((text, index) => String(start + index + 1) + "  " + text.slice(0, 400));
  return (
    <TextBlock
      title={node.path}
      lines={
        lines?.length
          ? lines
          : [file._tag === "Initial" ? m(msg("Loading…")) : m(msg("Source unavailable"))]
      }
    />
  );
}

function Explorer({ controller, status, target, disabled }: Omit<ContentProps, "config">) {
  const m = useMessages();
  const navigation = useNavigation<StackNavigationProp<DetailRoutes>>();
  const { scopeId, workspaceFingerprint, projectId, threadId } = status.scope;
  const browser = useMemo(
    () =>
      createMobileGraphBrowser(
        { scopeId, workspaceFingerprint, projectId, ...(threadId ? { threadId } : {}) },
        controller.query,
      ),
    [controller, scopeId, workspaceFingerprint, projectId, threadId],
  );
  const state = useSyncExternalStore(browser.subscribe, browser.getSnapshot, browser.getSnapshot);
  const [text, setText] = useState("");
  const [gitRef, setGitRef] = useState("");
  const [filters, setFilters] = useState<Partial<Record<MobileGraphFilter, string>>>({});
  const [isolate, setIsolate] = useState(false);
  const [pinned, setPinned] = useState<ReadonlySet<string>>(new Set());
  const [diagnostics, setDiagnostics] = useState(false);
  const [sourceId, setSourceId] = useState<string | null>(null);
  useEffect(() => {
    void browser.sync(status.revision, status.settings);
  }, [browser, status.revision, status.settings]);
  const graph = state.result?.intelligence;
  const selected = graph?.nodes.find((node) => node.id === state.selectedId);
  const filtered = graph
    ? filterMobileGraph(graph, filters, isolate ? state.selectedId : null, pinned)
    : null;
  const perspective = state.request.perspective;
  const browse = (mode: MobileGraphPerspective) => {
    setFilters({});
    setIsolate(false);
    const task =
      mode === "task" && threadId && !text.trim()
        ? mobileGraphTask(
            appAtomRegistry.get(
              environmentThreadDetails.timelineVisibleTurnItemsAtom({
                environmentId: target.environmentId,
                threadId,
              }),
            ),
          )
        : "";
    void browser.browse({
      perspective: mode,
      text: task || text,
      gitRef,
      ...(mode === "impact" && selected && selected.id.length <= 512
        ? { entityId: selected.id }
        : {}),
    });
  };
  const draft = async (node: ProjectIntelligenceNode, ask: boolean) => {
    if (!threadId || disabled) return;
    await waitForComposerDraftsLoaded();
    const existing = readComposerDraft(target.environmentId + ":" + threadId).text;
    const context = mobileGraphDraft(node, ask, m);
    queueComposerDraft(
      { environmentId: target.environmentId, threadId },
      [existing, context].filter(Boolean).join("\n"),
    );
    navigation.goBack();
  };
  return (
    <>
      <GroupedSection title={m(msg("Knowledge graph"))}>
        <GroupedRow
          title={m(mobileGraphPerspectives[perspective])}
          icon="point.3.connected.trianglepath.dotted"
          detail={graph?.mode}
          chevron
          onPress={async () => {
            const keys = Object.keys(mobileGraphPerspectives) as MobileGraphPerspective[];
            const index = await chooseOption(
              m(msg("Knowledge graph")),
              keys.map((key) => ({
                title: m(mobileGraphPerspectives[key]),
                selected: perspective === key,
              })),
            );
            const next = keys[index];
            if (next) browse(next);
          }}
        />
        <FieldRow
          placeholder={perspective === "task" ? m(msg("Current task")) : m(msg("Search"))}
          defaultValue={text}
          onChange={setText}
        />
        {perspective === "changes" ? (
          <FieldRow
            placeholder={m(msg("Git reference"))}
            defaultValue={gitRef}
            onChange={setGitRef}
          />
        ) : null}
        <ActionRow
          icon="magnifyingglass"
          title={m(msg("Search"))}
          busy={state.loading}
          busyTitle={m(msg("Loading…"))}
          onPress={() => browse(perspective)}
        />
        {state.canGoBack ? (
          <ActionRow
            icon="chevron.left"
            title={m(msg("Back"))}
            onPress={() => void browser.go(-1)}
          />
        ) : null}
        {state.canGoForward ? (
          <ActionRow
            icon="chevron.right"
            title={m(msg("Forward"))}
            onPress={() => void browser.go(1)}
          />
        ) : null}
        {graph
          ? (Object.keys(mobileGraphFilters) as MobileGraphFilter[]).map((key) => (
              <GroupedRow
                key={key}
                title={m(mobileGraphFilters[key])}
                detail={filters[key] || m(msg("All"))}
                chevron
                onPress={async () => {
                  const options = ["", ...mobileGraphFilterOptions(graph, key)];
                  const index = await chooseOption(
                    m(mobileGraphFilters[key]),
                    options.map((value) => ({
                      title: value || m(msg("All")),
                      selected: (filters[key] ?? "") === value,
                    })),
                  );
                  const choice = options[index];
                  if (choice !== undefined) setFilters({ ...filters, [key]: choice });
                }}
              />
            ))
          : null}
        {state.error ? <TextBlock tone="danger" lines={[state.error]} /> : null}
        {state.result ? (
          <ActionRow
            icon="info.circle"
            title={m(msg("Diagnostics"))}
            onPress={() => {
              if (!diagnostics) void browser.inspect();
              setDiagnostics(!diagnostics);
            }}
          />
        ) : null}
      </GroupedSection>
      {state.result && diagnostics ? (
        <GroupedSection title={m(msg("Usage history"))}>
          <TextBlock lines={mobileGraphDiagnostics(state.result, status, m, state.diagnostics)} />
          {state.diagnostics?.preview ? (
            <TextBlock title={m(msg("Source preview"))} lines={[state.diagnostics.preview]} />
          ) : null}
        </GroupedSection>
      ) : null}
      {selected ? (
        <GroupedSection title={mobileGraphCitation(selected)}>
          <TextBlock
            lines={[
              selected.feature,
              selected.summary,
              selected.reason,
              [
                selected.language,
                selected.provenance,
                selected.freshness,
                Math.round(selected.confidence * 100) + "%",
              ]
                .filter(Boolean)
                .join(" · "),
            ]}
          />
          {selected.path ? (
            <ActionRow
              icon="doc.text"
              title={m(msg("Open source"))}
              onPress={() => {
                if (!selected.path) return;
                if (threadId)
                  navigation.push("ThreadFile", {
                    environmentId: target.environmentId,
                    threadId,
                    path: selected.path,
                    line: selected.line ?? 1,
                  });
                else setSourceId(sourceId === selected.id ? null : selected.id);
              }}
            />
          ) : null}
          {selected.path && sourceId === selected.id && !threadId ? (
            <ProjectSource target={target} node={{ ...selected, path: selected.path }} />
          ) : null}
          {threadId ? (
            <>
              <ActionRow
                icon="bubble.left"
                title={m(msg("Ask agent"))}
                disabled={disabled}
                onPress={() => void draft(selected, true)}
              />
              <ActionRow
                icon="plus"
                title={m(msg("Add to context"))}
                disabled={disabled}
                onPress={() => void draft(selected, false)}
              />
            </>
          ) : null}
          <ActionRow
            icon="pin"
            title={pinned.has(selected.id) ? m(msg("Unpin")) : m(msg("Pin"))}
            onPress={() =>
              setPinned((prev) => {
                const next = new Set(prev);
                if (next.has(selected.id)) next.delete(selected.id);
                else next.add(selected.id);
                return next;
              })
            }
          />
          <ActionRow
            icon="scope"
            title={isolate ? m(msg("Show all")) : m(msg("Isolate"))}
            onPress={() => setIsolate(!isolate)}
          />
          {mobileGraphActions(selected, m, graph, pinned).map(({ label, request }) => (
            <ActionRow
              key={label}
              title={label}
              icon="arrow.triangle.branch"
              onPress={() => void browser.browse(request)}
            />
          ))}
          {filtered?.edges
            .filter((edge) => edge.source === selected.id || edge.target === selected.id)
            .slice(0, 20)
            .map((edge) => {
              const other = graph?.nodes.find(
                (node) => node.id === (edge.source === selected.id ? edge.target : edge.source),
              );
              return other ? (
                <GroupedRow
                  key={JSON.stringify([edge.source, edge.target, edge.kind, edge.path, edge.line])}
                  title={other.label}
                  subtitle={[
                    edge.source === selected.id ? "→" : "←",
                    edge.kind,
                    edge.path + ":" + edge.line,
                    edge.provenance,
                    Math.round(edge.confidence * 100) + "%",
                  ].join(" ")}
                  chevron
                  onPress={() => browser.select(other.id)}
                />
              ) : null;
            })}
        </GroupedSection>
      ) : null}
      {filtered ? (
        <GroupedSection title={m(mobileGraphPerspectives[perspective])}>
          {filtered.nodes.length === 0 ? (
            <TextBlock lines={[state.result?.summary || m(msg("No results"))]} />
          ) : null}
          {filtered.nodes.map((node) => (
            <GroupedRow
              key={node.id}
              title={node.label}
              subtitle={node.path ?? node.feature ?? node.kind}
              icon={pinned.has(node.id) ? "pin" : "circle"}
              selected={selected === node}
              onPress={() => browser.select(node.id)}
            />
          ))}
          {state.result?.nextCursor ? (
            <ActionRow
              icon="chevron.right"
              title={m(msg("Next"))}
              onPress={() => void browser.more()}
            />
          ) : null}
        </GroupedSection>
      ) : null}
    </>
  );
}
