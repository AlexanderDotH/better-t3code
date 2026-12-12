import {
  createMobileGraphBrowser,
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
  type ProjectIndexClientApi,
} from "@t3tools/client-runtime/project-indexing";
import type {
  EnvironmentId,
  ProjectIndexSettingsPatch,
  ProjectIndexStatusV1,
  ProjectIntelligenceNode,
  ServerConfig,
} from "@t3tools/contracts";
import { useNavigation } from "@react-navigation/native";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { ActivityIndicator, Pressable, ScrollView, View } from "react-native";
import { AppText as Text, AppTextInput as TextInput } from "../../components/ui/AppText";
import { Chip } from "../../components/ui/Chip";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentThreadDetails } from "../../state/threads";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { appendComposerDraftText } from "../../state/use-composer-drafts";
import { KnowledgeGraphCanvas } from "../knowledge-graph/KnowledgeGraphCanvas";
import { SettingsSection } from "../settings/components/SettingsSection";
import { SettingsSwitchRow } from "../settings/components/SettingsSwitchRow";
import { mobileIntelligenceCanvas } from "./mobile-project-index-graph";
import { ProjectIndexActionButton as Action } from "./ProjectIndexControls";
import { ProjectIndexSourceButton } from "./ProjectIndexSourceButton";

interface Props {
  readonly environmentId: EnvironmentId;
  readonly config: ServerConfig;
  readonly status: ProjectIndexStatusV1;
  readonly api: ProjectIndexClientApi;
  readonly disabled: boolean;
  readonly onUpdate: (patch: ProjectIndexSettingsPatch) => void;
}

function Options(props: Pick<Props, "config" | "status" | "disabled" | "onUpdate">) {
  const gt = useGT();
  const m = useMessages();
  const settings = props.status.settings;
  const [picker, setPicker] = useState<keyof typeof mobileIntelligenceModels | null>(null);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const enhancedAvailable =
    settings.enabled && props.status.defaults?.enabled !== false && !!settings.monthlyTokens;
  return (
    <SettingsSection title={gt`Project intelligence`} card>
      <View className="p-3">
        <Action
          label={open ? gt`Hide settings` : gt`Show settings`}
          onPress={() => setOpen(!open)}
        />
      </View>
      {open ? (
        <>
          <Text className="px-4 pb-2 text-sm text-foreground-muted">{gt`Enhanced indexing sends selected source excerpts to the configured models. Set a monthly token limit first. Metered providers also need a USD limit.`}</Text>
          {(
            Object.keys(mobileIntelligenceToggles) as (keyof typeof mobileIntelligenceToggles)[]
          ).map((key) => (
            <SettingsSwitchRow
              key={key}
              label={m(mobileIntelligenceToggles[key])}
              value={settings[key] ?? key !== "enhanced"}
              disabled={
                props.disabled || (key === "enhanced" && !settings.enhanced && !enhancedAvailable)
              }
              onValueChange={(value) => props.onUpdate({ [key]: value })}
            />
          ))}
          <View className="gap-3 px-4 pb-4">
            <Text className="font-t3-medium text-sm">{gt`Background priority`}</Text>
            <View className="flex-row flex-wrap gap-2">
              {(["low", "normal", "high"] as const).map((value) => (
                <Chip
                  key={value}
                  label={value === "low" ? gt`Low` : value === "high" ? gt`High` : gt`Normal`}
                  disabled={props.disabled}
                  selected={value === (settings.priority ?? "normal")}
                  onPress={() => props.onUpdate({ priority: value })}
                />
              ))}
            </View>
            {(
              Object.keys(mobileIntelligenceFields) as (keyof typeof mobileIntelligenceFields)[]
            ).map((key) => {
              const label = m(mobileIntelligenceFields[key]);
              const value = mobileSettingValue(settings, key);
              return (
                <View key={key} className="gap-1">
                  <Text className="text-sm font-t3-medium">{label}</Text>
                  <TextInput
                    key={value}
                    accessibilityLabel={label}
                    editable={!props.disabled}
                    className="min-h-11 rounded-xl bg-subtle px-3 text-sm text-foreground"
                    defaultValue={value}
                    autoCapitalize="none"
                    autoCorrect={false}
                    keyboardType={key.startsWith("excluded") ? "default" : "decimal-pad"}
                    onEndEditing={(event) => {
                      const next = event.nativeEvent.text;
                      if (props.disabled || next === value) return;
                      const patch = mobileSettingPatch(key, next);
                      setError(patch ? null : gt`Invalid value`);
                      if (patch) props.onUpdate(patch);
                    }}
                  />
                </View>
              );
            })}
            {error ? (
              <Text accessibilityRole="alert" className="text-sm text-danger-foreground">
                {error}
              </Text>
            ) : null}
            {(
              Object.keys(mobileIntelligenceModels) as (keyof typeof mobileIntelligenceModels)[]
            ).map((key) => {
              const options = mobileIntelligenceModelOptions(props.config, key, m);
              const title = m(mobileIntelligenceModels[key]);
              const selected = settings[key];
              return (
                <View key={key} className="gap-2">
                  <Text className="text-sm font-t3-medium">{title}</Text>
                  <Action
                    label={
                      selected ? selected.instanceId + " · " + selected.model : options[0]!.label
                    }
                    disabled={props.disabled}
                    onPress={() => setPicker(picker === key ? null : key)}
                  />
                  {picker === key ? (
                    <ScrollView
                      nestedScrollEnabled
                      className="max-h-60"
                      contentContainerClassName="gap-2"
                    >
                      {options.map(({ label, value }) => (
                        <Chip
                          key={JSON.stringify(value)}
                          label={label}
                          selected={
                            value && selected
                              ? value.instanceId === selected.instanceId &&
                                value.model === selected.model
                              : !value && !selected
                          }
                          disabled={props.disabled}
                          onPress={() => {
                            setPicker(null);
                            props.onUpdate({ [key]: value });
                          }}
                        />
                      ))}
                    </ScrollView>
                  ) : null}
                </View>
              );
            })}
          </View>
        </>
      ) : null}
    </SettingsSection>
  );
}

export function ProjectIntelligence(props: Props) {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const { scope, settings } = props.status;
  const { scopeId, workspaceFingerprint, projectId, threadId } = scope;
  const api = props.api;
  const browser = useMemo(
    () =>
      createMobileGraphBrowser(
        { scopeId, workspaceFingerprint, projectId, ...(threadId ? { threadId } : {}) },
        (input) => api.query({ ...input, projectId, ...(threadId ? { threadId } : {}) }),
      ),
    [api, scopeId, workspaceFingerprint, projectId, threadId],
  );
  const state = useSyncExternalStore(browser.subscribe, browser.getSnapshot, browser.getSnapshot);
  const [text, setText] = useState("");
  const [gitRef, setGitRef] = useState("");
  const [filters, setFilters] = useState<Partial<Record<MobileGraphFilter, string>>>({});
  const [activeFilter, setActiveFilter] = useState<MobileGraphFilter | null>(null);
  const [isolate, setIsolate] = useState(false);
  const [pinned, setPinned] = useState<ReadonlySet<string>>(new Set());
  const [diagnostics, setDiagnostics] = useState(false);
  const enabled =
    (settings.enabled && props.status.defaults?.enabled !== false) ||
    settings.lightweightEnabled !== false;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Re-read the active graph after a published revision or settings change.
  useEffect(() => {
    if (enabled) void browser.sync(props.status.revision, settings);
  }, [browser, enabled, props.status.revision, settings]);
  const result = enabled ? state.result : null;
  const graph = result?.intelligence;
  const selected = graph?.nodes.find((item) => item.id === state.selectedId);
  const filtered = graph
    ? filterMobileGraph(graph, filters, isolate ? state.selectedId : null, pinned)
    : null;
  const canvas = graph && filtered ? mobileIntelligenceCanvas(filtered, graph.revision) : null;
  const addContext = (node: ProjectIntelligenceNode, ask: boolean) => {
    if (!threadId || props.disabled) return;
    const value = mobileGraphDraft(node, ask, m);
    appendComposerDraftText(scopedThreadKey(props.environmentId, threadId), "\n" + value);
    navigation.goBack();
  };
  const browse = (perspective: MobileGraphPerspective) => {
    setIsolate(false);
    setFilters({});
    const task =
      perspective === "task" && threadId && !text.trim()
        ? mobileGraphTask(
            appAtomRegistry.get(
              environmentThreadDetails.timelineVisibleTurnItemsAtom({
                environmentId: props.environmentId,
                threadId,
              }),
            ),
          )
        : "";
    void browser.browse({
      perspective,
      text: task || text,
      gitRef,
      ...(perspective === "impact" && selected && selected.id.length <= 512
        ? { entityId: selected.id }
        : {}),
    });
  };
  return (
    <>
      {enabled ? (
        <SettingsSection title={gt`Knowledge graph`} card>
          <View className="p-4 gap-3">
            <View className="flex-row flex-wrap items-center gap-2">
              <Chip
                label={gt`Back`}
                disabled={!state.canGoBack}
                onPress={() => void browser.go(-1)}
              />
              <Chip
                label={gt`Forward`}
                disabled={!state.canGoForward}
                onPress={() => void browser.go(1)}
              />
              <Chip
                label={gt`Refresh`}
                disabled={state.loading}
                onPress={() => void browser.refresh()}
              />
              {state.loading ? <ActivityIndicator /> : null}
              {graph ? (
                <Text className="text-xs text-foreground-muted">
                  {graph.mode === "enhanced"
                    ? gt`Enhanced indexing`
                    : graph.mode === "full"
                      ? gt`Full indexing`
                      : gt`Lightweight graph`}
                </Text>
              ) : null}
            </View>
            <TextInput
              placeholder={gt`Search`}
              accessibilityLabel={gt`Search`}
              autoCapitalize="none"
              value={text}
              onChangeText={setText}
              className="rounded-xl bg-subtle px-3 py-3 text-sm text-foreground"
              onSubmitEditing={() => browse(state.request.perspective)}
            />
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerClassName="gap-2"
            >
              {(Object.keys(mobileGraphPerspectives) as MobileGraphPerspective[]).map((key) => (
                <Chip
                  key={key}
                  label={m(mobileGraphPerspectives[key])}
                  selected={state.request.perspective === key}
                  onPress={() => browse(key)}
                />
              ))}
            </ScrollView>
            {state.request.perspective === "changes" ? (
              <TextInput
                placeholder={gt`Git reference`}
                accessibilityLabel={gt`Git reference`}
                value={gitRef}
                autoCapitalize="none"
                onChangeText={setGitRef}
                onSubmitEditing={() => browse("changes")}
                className="rounded-xl bg-subtle px-3 py-3 text-sm text-foreground"
              />
            ) : null}
            <View className="flex-row flex-wrap gap-2">
              <Chip label={gt`Search`} onPress={() => browse(state.request.perspective)} />
              {(Object.keys(mobileGraphFilters) as MobileGraphFilter[]).map((key) => (
                <Chip
                  key={key}
                  label={filters[key] || m(mobileGraphFilters[key])}
                  selected={!!filters[key] || activeFilter === key}
                  onPress={() => setActiveFilter(activeFilter === key ? null : key)}
                />
              ))}
            </View>
            {activeFilter && graph ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerClassName="gap-2"
              >
                {["", ...mobileGraphFilterOptions(graph, activeFilter)].map((value) => (
                  <Chip
                    key={value}
                    label={value || gt`All`}
                    onPress={() => {
                      setFilters({ ...filters, [activeFilter]: value });
                      setActiveFilter(null);
                    }}
                  />
                ))}
              </ScrollView>
            ) : null}
            {state.error ? (
              <Text accessibilityRole="alert" className="text-sm text-danger-foreground">
                {state.error}
              </Text>
            ) : null}
            {state.request.perspective === "task" && !state.request.text ? (
              <Text className="text-sm text-foreground-muted">{gt`Enter a task to find related code.`}</Text>
            ) : null}
            {canvas && canvas.view.nodes.length ? (
              <View className="h-[320px] overflow-hidden rounded-xl bg-subtle">
                <KnowledgeGraphCanvas
                  view={canvas.view}
                  selectedNodeId={
                    state.selectedId ? (canvas.entityNodeIds.get(state.selectedId) ?? null) : null
                  }
                  query=""
                  onSelectNode={(id) =>
                    browser.select(id ? (canvas.nodeEntityIds.get(id) ?? null) : null)
                  }
                />
              </View>
            ) : result ? (
              <Text className="text-sm text-foreground-muted">
                {result.summary || gt`No results`}
              </Text>
            ) : null}
            {selected ? (
              <View className="p-3 gap-2 rounded-xl bg-subtle">
                <Text selectable className="font-t3-semibold text-sm">
                  {mobileGraphCitation(selected)}
                </Text>
                <Text selectable className="text-xs text-foreground-muted">
                  {[
                    selected.feature,
                    selected.language,
                    selected.provenance,
                    selected.freshness,
                    Math.round(selected.confidence * 100) + "%",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </Text>
                {selected.summary ? (
                  <Text selectable className="text-sm">
                    {selected.summary}
                  </Text>
                ) : null}
                {selected.reason ? (
                  <Text selectable className="text-xs text-foreground-muted">
                    {selected.reason}
                  </Text>
                ) : null}
                <View className="flex-row flex-wrap gap-2">
                  <Chip
                    label={pinned.has(selected.id) ? gt`Unpin` : gt`Pin`}
                    onPress={() =>
                      setPinned((prev) => {
                        const next = new Set(prev);
                        if (next.has(selected.id)) next.delete(selected.id);
                        else next.add(selected.id);
                        return next;
                      })
                    }
                  />
                  <Chip
                    label={isolate ? gt`Show all` : gt`Isolate`}
                    selected={isolate}
                    onPress={() => setIsolate(!isolate)}
                  />
                  {threadId ? (
                    <>
                      <Chip
                        label={gt`Ask agent`}
                        disabled={props.disabled}
                        onPress={() => addContext(selected, true)}
                      />
                      <Chip
                        label={gt`Add to context`}
                        disabled={props.disabled}
                        onPress={() => addContext(selected, false)}
                      />
                    </>
                  ) : null}
                  {mobileGraphActions(selected, m, graph, pinned).map(({ label, request }) => (
                    <Chip key={label} label={label} onPress={() => void browser.browse(request)} />
                  ))}
                </View>
                {selected.path ? (
                  <ProjectIndexSourceButton
                    environmentId={props.environmentId}
                    scope={scope}
                    source={{
                      filePath: selected.path,
                      range: {
                        startColumn: 1,
                        endColumn: 1,
                        startLine: selected.line ?? 1,
                        endLine: selected.endLine ?? selected.line ?? 1,
                      },
                    }}
                  />
                ) : null}
                {filtered?.edges
                  .filter((edge) => edge.source === selected.id || edge.target === selected.id)
                  .slice(0, 20)
                  .map((edge) => {
                    const other = graph?.nodes.find(
                      (node) =>
                        node.id === (edge.source === selected.id ? edge.target : edge.source),
                    );
                    return other ? (
                      <Pressable
                        key={JSON.stringify([
                          edge.source,
                          edge.target,
                          edge.kind,
                          edge.path,
                          edge.line,
                        ])}
                        accessibilityRole="button"
                        className="gap-1 rounded-xl p-2 bg-card"
                        onPress={() => browser.select(other.id)}
                      >
                        <Text className="text-sm font-t3-medium">
                          {[edge.source === selected.id ? "→" : "←", edge.kind, other.label].join(
                            " ",
                          )}
                        </Text>
                        <Text className="text-xs text-foreground-muted">
                          {[
                            edge.path + ":" + edge.line,
                            edge.provenance,
                            Math.round(edge.confidence * 100) + "%",
                          ].join(" · ")}
                        </Text>
                        {edge.excerpt ? (
                          <Text className="text-xs font-mono" numberOfLines={3}>
                            {edge.excerpt}
                          </Text>
                        ) : null}
                      </Pressable>
                    ) : null;
                  })}
              </View>
            ) : null}
            <ScrollView nestedScrollEnabled className="max-h-72" contentContainerClassName="gap-1">
              {filtered?.nodes.map((node) => (
                <Pressable
                  key={node.id}
                  accessibilityRole="button"
                  accessibilityState={{ selected: node.id === selected?.id }}
                  onPress={() => browser.select(node.id)}
                  className="min-h-11 justify-center rounded-xl bg-subtle p-2"
                >
                  <Text className="font-t3-medium text-sm" numberOfLines={1}>
                    {(pinned.has(node.id) ? "★ " : "") + node.label}
                  </Text>
                  <Text className="text-xs text-foreground-muted" numberOfLines={1}>
                    {node.path ?? node.feature ?? node.kind}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
            {result?.nextCursor ? (
              <Action label={gt`Next`} onPress={() => void browser.more()} />
            ) : null}
            {result ? (
              <Action
                label={gt`Diagnostics`}
                onPress={() => {
                  if (!diagnostics) void browser.inspect();
                  setDiagnostics(!diagnostics);
                }}
              />
            ) : null}
            {result && diagnostics ? (
              <>
                <Text selectable className="text-sm">
                  {[
                    ...mobileGraphDiagnostics(result, props.status, m, state.diagnostics),
                    props.status.updatedAt,
                  ].join("\n")}
                </Text>
                {state.diagnostics?.preview ? (
                  <>
                    <Text className="font-t3-semibold text-sm">{gt`Source preview`}</Text>
                    <Text selectable className="text-xs font-mono">
                      {state.diagnostics.preview}
                    </Text>
                  </>
                ) : null}
              </>
            ) : null}
          </View>
        </SettingsSection>
      ) : null}
      <Options {...props} />
    </>
  );
}
