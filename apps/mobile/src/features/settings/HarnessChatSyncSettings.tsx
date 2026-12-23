import { useGT, msg } from "gt-react-native";
import { m, type MessageResolver } from "../../betterT3/messages";
import type { InterfaceTranslator } from "@t3tools/shared/interfaceLanguage";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type {
  EnvironmentId,
  HarnessChatSessionId,
  HarnessChatSummary,
  HarnessChatSyncListResult,
  HarnessChatSyncRunResult,
  HarnessChatSyncSource,
  ProjectId,
} from "@t3tools/contracts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Alert, Modal, Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text, AppTextInput as TextInput } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import { agentSettingsEnvironment } from "../../state/agent-settings";
import { useEnvironmentServerConfig } from "../../state/entities";
import { useAtomCommand } from "../../state/use-atom-command";
import { ProjectSettingsSelect } from "./ProjectSettingsFields";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";
import { useMobileInterfaceTranslator } from "../../localization/useMobileInterfaceTranslator";
import {
  applyHarnessChatTarget,
  buildHarnessChatSyncRunInput,
  clearHarnessChatSelection,
  createHarnessChatSelection,
  HARNESS_CHAT_SYNC_PAGE_SIZE,
  harnessChatSelectedCount,
  harnessChatNeedsTargetResolution,
  harnessChatStatusState,
  isHarnessChatSelected,
  selectAllHarnessChats,
  supportsHarnessChatSync,
  toggleHarnessChatSelection,
  type HarnessChatSelectionState,
} from "./harness-chat-sync-settings";

function failureMessage(
  result: Parameters<typeof squashAtomCommandFailure>[0],
  fallback: string,
): string {
  const error = squashAtomCommandFailure(result);
  return error instanceof Error ? error.message : fallback;
}

function formatUpdatedAt(value: string | null, translator: InterfaceTranslator): string {
  if (value === null) return translator.message("settings.harness.noDatedChats");
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : translator.date(date, { timeStyle: "short" });
}

function mergeChats(
  current: ReadonlyArray<HarnessChatSummary>,
  incoming: ReadonlyArray<HarnessChatSummary>,
): ReadonlyArray<HarnessChatSummary> {
  const byId = new Map(current.map((chat) => [chat.sessionId, chat]));
  for (const chat of incoming) byId.set(chat.sessionId, chat);
  return [...byId.values()];
}

function resultSummary(result: HarnessChatSyncRunResult, translator: InterfaceTranslator): string {
  return translator.message("settings.harness.syncSummary", {
    synced: translator.number(result.syncedCount),
    selected: translator.number(result.selectedCount),
    chatNoun: translator.message(
      result.selectedCount === 1
        ? "settings.harness.chatNounOne"
        : "settings.harness.chatNounOther",
    ),
    messages: translator.number(result.messagesImported),
  });
}

function sourceSummary(input: {
  readonly source: HarnessChatSyncSource;
  readonly visibleCount: number;
  readonly totalMatching: number;
  readonly changedMatching: number;
  readonly countsAreComplete: boolean;
  readonly translator: InterfaceTranslator;
}): string {
  const { translator } = input;
  const changed = translator.number(input.changedMatching);
  if (!input.countsAreComplete) {
    const visible = translator.number(input.visibleCount);
    return input.changedMatching > 0
      ? translator.message("settings.harness.shownMoreUpdates", { visible, changed })
      : translator.message("settings.harness.shownMore", { visible });
  }
  const parts = [
    translator.message("settings.harness.chatCount", {
      count: input.totalMatching,
      formattedCount: translator.number(input.totalMatching),
    }),
    input.changedMatching > 0
      ? translator.message("settings.harness.changedCount", {
          count: input.changedMatching,
          formattedCount: changed,
        })
      : null,
    formatUpdatedAt(input.source.latestUpdatedAt, translator),
  ];
  return parts.filter((part) => part !== null).join(" · ");
}

function projectTargetLabel(
  chat: HarnessChatSummary,
  projectsById: ReadonlyMap<ProjectId, EnvironmentProject>,
  resolve: MessageResolver = m,
): string {
  if (chat.targetProject.kind === "existing") {
    return (
      projectsById.get(chat.targetProject.projectId)?.title ?? resolve(msg("Existing project"))
    );
  }
  if (chat.targetProject.kind === "create") {
    return resolve(msg`Create ${{ name: chat.targetProject.suggestedName }}`);
  }
  return resolve(msg("Project needed"));
}

function HarnessChatRow(props: {
  readonly chat: HarnessChatSummary;
  readonly selected: boolean;
  readonly projectsById: ReadonlyMap<ProjectId, EnvironmentProject>;
  readonly onToggle: () => void;
}) {
  const translator = useMobileInterfaceTranslator();
  const status = harnessChatStatusState(props.chat);
  const detailParts = [
    props.chat.messageCount > 0
      ? translator.message("settings.harness.messageCount", {
          count: props.chat.messageCount,
          formattedCount: translator.number(props.chat.messageCount),
        })
      : null,
    status.activeElsewhere ? translator.message("settings.harness.activeElsewhere") : null,
    status.linkedThreadId !== null ? translator.message("settings.harness.linked") : null,
    status.changesAvailable ? translator.message("mobile.ui.changesAvailable") : null,
    status.archived ? translator.message("chat.deepPlan.archived") : null,
  ].filter((part): part is string => part !== null);

  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked: props.selected }}
      onPress={props.onToggle}
      className="flex-row items-start gap-3 border-t border-border-subtle p-4"
    >
      <View className="mt-0.5 size-6 items-center justify-center rounded-lg border border-border">
        {props.selected ? (
          <SymbolView
            name="checkmark"
            size={15}
            tintColorClassName="accent-icon"
            type="monochrome"
            weight="semibold"
          />
        ) : null}
      </View>
      <View className="min-w-0 flex-1 gap-1">
        <Text className="text-base font-t3-medium text-foreground" numberOfLines={2}>
          {props.chat.title}
        </Text>
        {props.chat.preview ? (
          <Text className="text-sm leading-normal text-foreground-muted" numberOfLines={2}>
            {props.chat.preview}
          </Text>
        ) : null}
        <Text className="text-xs text-foreground-muted" numberOfLines={1}>
          {props.chat.cwd ?? translator.message("settings.harness.noWorkingDirectory")}
        </Text>
        {detailParts.length > 0 ? (
          <Text className="text-xs text-foreground-muted">{detailParts.join(" · ")}</Text>
        ) : null}
        <Text
          className={
            props.chat.targetProject.kind === "unresolved"
              ? "text-xs font-t3-medium text-danger-foreground"
              : "text-xs font-t3-medium text-foreground"
          }
        >
          {projectTargetLabel(props.chat, props.projectsById)}
        </Text>
      </View>
    </Pressable>
  );
}

function HarnessChatTargetResolverModal(props: {
  readonly chat: HarnessChatSummary | null;
  readonly unresolvedCount: number;
  readonly allowApplyToAll: boolean;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly onClose: () => void;
  readonly onResolve: (projectId: ProjectId, applyToAll: boolean) => void;
}) {
  const translator = useMobileInterfaceTranslator();
  const insets = useSafeAreaInsets();
  const [applyToAll, setApplyToAll] = useState(false);
  const sortedProjects = useMemo(
    () => [...props.projects].sort((left, right) => left.title.localeCompare(right.title)),
    [props.projects],
  );

  return (
    <Modal
      animationType="slide"
      presentationStyle="pageSheet"
      visible={props.chat !== null}
      onRequestClose={props.onClose}
    >
      <View className="flex-1 bg-sheet">
        <View className="flex-row items-center border-b border-border px-5 py-4">
          <Text className="flex-1 text-xl font-t3-semibold text-foreground">
            {translator.message("mobile.settings.harness.chooseProject")}
          </Text>
          <Pressable accessibilityRole="button" onPress={props.onClose} className="px-2 py-1">
            <Text className="text-base font-t3-medium text-foreground">
              {translator.message("common.cancel")}
            </Text>
          </Pressable>
        </View>
        <ScrollView
          className="flex-1"
          contentContainerClassName="gap-5 px-5 pt-4"
          contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
        >
          <View className="gap-1 px-2">
            <Text className="text-base font-t3-medium text-foreground">
              {props.chat?.title ?? translator.message("mobile.settings.harness.missingWorkspace")}
            </Text>
            <Text className="text-sm leading-normal text-foreground-muted">
              {translator.message("mobile.settings.harness.resolveDescription")}
            </Text>
          </View>
          {props.allowApplyToAll ? (
            <View className="flex-row items-center gap-3 rounded-[24px] bg-card p-4">
              <View className="min-w-0 flex-1">
                <Text className="text-base text-foreground">
                  {translator.message("mobile.settings.harness.applyAll")}
                </Text>
                <Text className="text-sm text-foreground-muted">
                  {props.unresolvedCount > 1
                    ? translator.message("mobile.settings.harness.applySelected", {
                        count: props.unresolvedCount,
                      })
                    : translator.message("mobile.settings.harness.applyUnloaded")}
                </Text>
              </View>
              <ThemedSwitch value={applyToAll} onValueChange={setApplyToAll} />
            </View>
          ) : null}
          <View className="overflow-hidden rounded-[24px] bg-card">
            {sortedProjects.length === 0 ? (
              <Text className="p-5 text-center text-sm leading-normal text-foreground-muted">
                {translator.message("mobile.settings.harness.addProject")}
              </Text>
            ) : (
              sortedProjects.map((project, index) => (
                <Pressable
                  key={project.id}
                  accessibilityRole="button"
                  onPress={() => props.onResolve(project.id, applyToAll)}
                  className={
                    index === 0 ? "gap-0.5 p-4" : "gap-0.5 border-t border-border-subtle p-4"
                  }
                >
                  <Text className="text-base font-t3-medium text-foreground">{project.title}</Text>
                  <Text className="text-sm text-foreground-muted" numberOfLines={1}>
                    {project.workspaceRoot}
                  </Text>
                </Pressable>
              ))
            )}
          </View>
        </ScrollView>
      </View>
    </Modal>
  );
}

function SupportedHarnessChatSource(props: {
  readonly environmentId: EnvironmentId;
  readonly source: HarnessChatSyncSource;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly onSynced: () => void;
  readonly active: boolean;
}) {
  const gt = useGT();
  const translator = useMobileInterfaceTranslator();
  const listChats = useAtomCommand(agentSettingsEnvironment.harnessChatSync.list, {
    reportFailure: false,
  });
  const runSync = useAtomCommand(agentSettingsEnvironment.harnessChatSync.run, {
    reportFailure: false,
  });
  const refreshStatus = useAtomCommand(agentSettingsEnvironment.harnessChatSync.status, {
    reportFailure: false,
  });
  const [selectedInstanceId, setPreferredInstanceId] = useState(
    props.source.preferredInstanceId ?? props.source.instanceIds[0] ?? null,
  );
  const preferredInstanceId =
    selectedInstanceId !== null && props.source.instanceIds.includes(selectedInstanceId)
      ? selectedInstanceId
      : (props.source.preferredInstanceId ?? props.source.instanceIds[0] ?? null);
  const [queryDraft, setQueryDraft] = useState("");
  const [query, setQuery] = useState("");
  const [includeArchived, setIncludeArchived] = useState(false);
  const [selection, setSelection] = useState<HarnessChatSelectionState>(createHarnessChatSelection);
  const [chats, setChats] = useState<ReadonlyArray<HarnessChatSummary>>([]);
  const [nextCursor, setNextCursor] = useState<HarnessChatSyncListResult["nextCursor"]>(null);
  const [totalMatching, setTotalMatching] = useState(0);
  const [changedMatching, setChangedMatching] = useState(0);
  const [countsAreComplete, setCountsAreComplete] = useState(true);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshingStatus, setRefreshingStatus] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<HarnessChatSyncRunResult | null>(null);
  const [targetResolutions, setTargetResolutions] = useState<
    ReadonlyMap<HarnessChatSessionId, ProjectId>
  >(() => new Map());
  const [unresolvedTargetProjectId, setUnresolvedTargetProjectId] = useState<ProjectId | null>(
    null,
  );
  const [resolverSessionId, setResolverSessionId] = useState<HarnessChatSessionId | null>(null);
  const requestSequence = useRef(0);
  const projectsById = useMemo(
    () => new Map(props.projects.map((project) => [project.id, project])),
    [props.projects],
  );

  const loadPage = useCallback(
    async (cursor: HarnessChatSyncListResult["nextCursor"]) => {
      const sequence = requestSequence.current + 1;
      requestSequence.current = sequence;
      if (cursor === null) setLoading(true);
      if (cursor !== null) setLoadingMore(true);
      setError(null);
      const result = await listChats({
        environmentId: props.environmentId,
        input: {
          sourceId: props.source.id,
          query,
          includeArchived,
          limit: HARNESS_CHAT_SYNC_PAGE_SIZE,
          ...(cursor === null ? {} : { cursor }),
        },
      });
      if (requestSequence.current !== sequence) return;
      setLoading(false);
      setLoadingMore(false);
      if (result._tag === "Failure") {
        if (!isAtomCommandInterrupted(result)) {
          setError(
            failureMessage(result, translator.message("mobile.ui.couldNotLoadHarnessChats")),
          );
        }
        return;
      }
      setChats((current) =>
        cursor === null ? result.value.chats : mergeChats(current, result.value.chats),
      );
      setNextCursor(result.value.nextCursor);
      setTotalMatching(result.value.totalMatching);
      setChangedMatching(result.value.changedMatching);
      setCountsAreComplete(result.value.countsAreComplete ?? true);
    },
    [includeArchived, listChats, props.environmentId, props.source.id, query, translator],
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Load provider chats while this source is active and invalidate pending replies when it closes.
  useEffect(() => {
    if (!props.active) return;
    // oxlint-disable-next-line react/set-state-in-effect -- The active source request owns its loading/error state until the remote list settles.
    void loadPage(null);
    return () => {
      requestSequence.current += 1;
    };
  }, [loadPage, props.active]);

  const selectedUnresolved = useMemo(
    () =>
      chats.filter((chat) =>
        harnessChatNeedsTargetResolution({
          chat,
          selection,
          targetResolutions,
          unresolvedTargetProjectId,
        }),
      ),
    [chats, selection, targetResolutions, unresolvedTargetProjectId],
  );
  const resolverChat =
    resolverSessionId === null
      ? null
      : (chats.find((chat) => chat.sessionId === resolverSessionId) ?? null);
  const selectedCount = harnessChatSelectedCount(
    selection,
    totalMatching,
    chats.map((chat) => chat.sessionId),
  );
  const selectionValues = {
    selected: translator.number(selection.mode === "only" ? selection.sessionIds.size : 0),
    excluded: translator.number(
      selection.mode === "allMatching" ? selection.excludedSessionIds.size : 0,
    ),
    visible: translator.number(chats.length),
    total: translator.number(totalMatching),
    changed: translator.number(changedMatching),
  };
  const selectionLabel = translator.message(
    selection.mode === "allMatching"
      ? selection.excludedSessionIds.size > 0
        ? countsAreComplete
          ? "settings.harness.allExceptComplete"
          : "settings.harness.allExceptIncomplete"
        : countsAreComplete
          ? "settings.harness.allSelectedComplete"
          : "settings.harness.allSelectedIncomplete"
      : countsAreComplete
        ? "settings.harness.someSelectedComplete"
        : "settings.harness.someSelectedIncomplete",
    selectionValues,
  );

  const refreshLoadedStatuses = useCallback(async () => {
    if (refreshingStatus || chats.length === 0) return;
    setRefreshingStatus(true);
    setError(null);
    const result = await refreshStatus({
      environmentId: props.environmentId,
      input: { sourceId: props.source.id, sessionIds: chats.map((chat) => chat.sessionId) },
    });
    setRefreshingStatus(false);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        setError(
          failureMessage(result, translator.message("mobile.ui.couldNotRefreshHarnessChatStatus")),
        );
      }
      return;
    }
    const byId = new Map(result.value.statuses.map((status) => [status.sessionId, status]));
    setChats((current) =>
      current.map((chat) => {
        const status = byId.get(chat.sessionId);
        if (!status) return chat;
        return {
          ...chat,
          activity: status.activity,
          hasChanges: status.hasChanges,
          link: status.link,
        };
      }),
    );
  }, [chats, props.environmentId, props.source.id, refreshStatus, refreshingStatus, translator]);

  const performSync = async (
    resolutions: ReadonlyMap<HarnessChatSessionId, ProjectId>,
    unresolvedProjectId: ProjectId | null,
  ) => {
    if (syncing) return;
    setSyncing(true);
    setError(null);
    setLastResult(null);
    const result = await runSync({
      environmentId: props.environmentId,
      input: buildHarnessChatSyncRunInput({
        sourceId: props.source.id,
        preferredInstanceId,
        selection,
        query,
        includeArchived,
        targetResolutions: resolutions,
        unresolvedTargetProjectId: unresolvedProjectId,
      }),
    });
    setSyncing(false);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        const message = failureMessage(
          result,
          translator.message("mobile.ui.couldNotSyncHarnessChats"),
        );
        setError(message);
        Alert.alert(translator.message("mobile.ui.couldNotSyncChats"), message);
      }
      return;
    }
    setLastResult(result.value);
    props.onSynced();
    void loadPage(null);
  };

  const startSync = useCallback(() => {
    if (selectedCount === 0 || syncing) return;
    const unresolved = selectedUnresolved[0];
    if (unresolved) {
      if (props.projects.length === 0) {
        Alert.alert(
          translator.message("mobile.ui.projectRequired"),
          translator.message("mobile.ui.addAProjectInThisEnvironmentBefore"),
        );
        return;
      }
      setResolverSessionId(unresolved.sessionId);
      return;
    }
    void performSync(targetResolutions, unresolvedTargetProjectId);
  }, [
    performSync,
    props.projects.length,
    selectedCount,
    selectedUnresolved,
    syncing,
    targetResolutions,
    unresolvedTargetProjectId,
    translator,
  ]);

  const resolveTarget = useCallback(
    (projectId: ProjectId, applyToAll: boolean) => {
      if (resolverChat === null) return;
      const next = applyHarnessChatTarget({
        current: targetResolutions,
        sessionId: resolverChat.sessionId,
        unresolvedSessionIds: selectedUnresolved.map((chat) => chat.sessionId),
        projectId,
        applyToAll,
      });
      setTargetResolutions(next);
      setResolverSessionId(null);
      if (applyToAll) {
        setUnresolvedTargetProjectId(projectId);
        void performSync(next, projectId);
        return;
      }
      const remaining = selectedUnresolved.find((chat) => !next.has(chat.sessionId));
      if (remaining) {
        setResolverSessionId(remaining.sessionId);
        return;
      }
      void performSync(next, unresolvedTargetProjectId);
    },
    [performSync, resolverChat, selectedUnresolved, targetResolutions, unresolvedTargetProjectId],
  );

  return (
    <View className="gap-2">
      <SettingsSection card title={`${props.source.label} · ${props.source.driver}`}>
        {props.source.instanceIds.length > 1 ? (
          <ProjectSettingsSelect
            label={translator.message("settings.harness.providerAccount", {
              provider: props.source.label,
            })}
            value={preferredInstanceId}
            options={props.source.instanceIds.map((value) => ({ value, label: value }))}
            disabled={syncing}
            onChange={(value) =>
              setPreferredInstanceId(props.source.instanceIds.find((id) => id === value) ?? null)
            }
          />
        ) : null}
        <View className="gap-1 p-4">
          <Text className="text-sm text-foreground-muted">
            {loading
              ? translator.message("mobile.settings.harness.checking")
              : sourceSummary({
                  source: props.source,
                  visibleCount: chats.length,
                  totalMatching,
                  changedMatching,
                  countsAreComplete,
                  translator,
                })}
          </Text>
          {props.source.status.kind === "supported" &&
          !props.source.status.supportsActivityStatus ? (
            <Text className="text-xs leading-normal text-foreground-muted">
              {translator.message("mobile.settings.harness.activityUnsupported")}
            </Text>
          ) : null}
        </View>
        <View className="flex-row items-center gap-2 border-t border-border-subtle p-3">
          <TextInput
            accessibilityLabel={gt`Search ${{ source: props.source.label }} chats`}
            autoCapitalize="none"
            autoCorrect={false}
            className="min-w-0 flex-1 rounded-xl bg-sheet px-3 py-2 text-base text-foreground"
            onChangeText={setQueryDraft}
            onSubmitEditing={() => setQuery(queryDraft.trim())}
            placeholder={translator.message("mobile.settings.harness.searchChats")}

            returnKeyType="search"
            value={queryDraft}
          />
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              const nextQuery = queryDraft.trim();
              if (nextQuery === query) void loadPage(null);
              if (nextQuery !== query) setQuery(nextQuery);
            }}
            className="rounded-xl bg-foreground px-3 py-2"
          >
            <Text className="font-t3-medium text-screen">
              {translator.message("common.search")}
            </Text>
          </Pressable>
        </View>
        <SettingsSwitchRow
          icon="archivebox.fill"
          label={translator.message("mobile.settings.harness.includeArchived")}
          subtitle={translator.message("mobile.settings.harness.topLevelOnly")}
          value={includeArchived}
          onValueChange={setIncludeArchived}
        />
        <View className="flex-row items-center gap-3 border-t border-border-subtle px-4 py-3">
          <Text className="min-w-0 flex-1 text-sm text-foreground-muted">{selectionLabel}</Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => setSelection(clearHarnessChatSelection())}
          >
            <Text className="font-t3-medium text-foreground">
              {translator.message("mobile.settings.harness.clearAll")}
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={() => setSelection((current) => selectAllHarnessChats(current))}
          >
            <Text className="font-t3-medium text-foreground">
              {translator.message("mobile.settings.harness.selectAll")}
            </Text>
          </Pressable>
        </View>
        {loading ? (
          <View className="items-center gap-2 border-t border-border-subtle p-6">
            <ActivityIndicator size="small" />
            <Text className="text-sm text-foreground-muted">
              {translator.message("mobile.settings.harness.loadingChats")}
            </Text>
          </View>
        ) : chats.length === 0 ? (
          <Text className="border-t border-border-subtle p-5 text-center text-sm text-foreground-muted">
            {translator.message("mobile.settings.harness.noMatches")}
          </Text>
        ) : (
          chats.map((chat) => (
            <HarnessChatRow
              key={chat.sessionId}
              chat={chat}
              projectsById={projectsById}
              selected={isHarnessChatSelected(selection, chat.sessionId)}
              onToggle={() =>
                setSelection((current) => toggleHarnessChatSelection(current, chat.sessionId))
              }
            />
          ))
        )}
        {nextCursor !== null ? (
          <Pressable
            accessibilityRole="button"
            disabled={loadingMore}
            onPress={() => void loadPage(nextCursor)}
            className="border-t border-border-subtle p-4 disabled:opacity-40"
          >
            <Text className="text-center font-t3-medium text-foreground">
              {loadingMore
                ? translator.message("common.loading")
                : translator.message("mobile.settings.harness.viewMore")}
            </Text>
          </Pressable>
        ) : null}
        <View className="flex-row items-center gap-3 border-t border-border-subtle p-4">
          <Pressable
            accessibilityRole="button"
            disabled={refreshingStatus || chats.length === 0}
            onPress={() => void refreshLoadedStatuses()}
            className="flex-1 rounded-xl border border-border px-3 py-2 disabled:opacity-40"
          >
            <Text className="text-center font-t3-medium text-foreground">
              {refreshingStatus
                ? translator.message("mobile.settings.harness.refreshing")
                : translator.message("mobile.settings.harness.refreshStatus")}
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ busy: syncing, disabled: syncing || selectedCount === 0 }}
            disabled={syncing || selectedCount === 0}
            onPress={startSync}
            className="flex-1 rounded-xl bg-foreground px-3 py-2 disabled:opacity-40"
          >
            <Text className="text-center font-t3-medium text-screen">
              {syncing
                ? translator.message("mobile.settings.harness.syncing")
                : translator.message("mobile.settings.harness.syncSelected")}
            </Text>
          </Pressable>
        </View>
      </SettingsSection>
      {changedMatching > 0 ? (
        <Text className="px-2 text-xs text-foreground-muted">
          {translator.message("mobile.settings.harness.changedMatches", {
            count: `${changedMatching}${countsAreComplete ? "" : "+"}`,
          })}
        </Text>
      ) : null}
      {lastResult ? (
        <View className="gap-1 px-2">
          <Text className="text-sm font-t3-medium text-foreground">
            {resultSummary(lastResult, translator)}
          </Text>
          {lastResult.failures.map((failure) => (
            <Text
              key={`${failure.sessionId}:${failure.code}`}
              className="text-xs leading-normal text-danger-foreground"
            >
              {failure.message}
              {failure.retryable
                ? translator.message("mobile.ui.retryAfterFixingTheSourceOrProject")
                : ""}
            </Text>
          ))}
        </View>
      ) : null}
      {error ? (
        <Pressable accessibilityRole="button" onPress={() => void loadPage(null)} className="px-2">
          <Text className="text-sm leading-normal text-danger-foreground">
            {error} {translator.message("mobile.settings.harness.tapRetry")}
          </Text>
        </Pressable>
      ) : null}
      <HarnessChatTargetResolverModal
        key={resolverChat?.sessionId ?? "closed"}
        chat={resolverChat}
        unresolvedCount={selectedUnresolved.length}
        allowApplyToAll={selection.mode === "allMatching" || selectedUnresolved.length > 1}
        projects={props.projects}
        onClose={() => setResolverSessionId(null)}
        onResolve={resolveTarget}
      />
    </View>
  );
}

function HarnessChatSourceCard(props: {
  readonly environmentId: EnvironmentId;
  readonly source: HarnessChatSyncSource;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly onSynced: () => void;
  readonly active: boolean;
}) {
  const translator = useMobileInterfaceTranslator();
  if (props.source.status.kind === "supported") {
    return <SupportedHarnessChatSource {...props} />;
  }

  return (
    <SettingsSection card title={`${props.source.label} · ${props.source.driver}`}>
      <View className="gap-1 p-4">
        <Text className="text-base font-t3-medium text-foreground">
          {props.source.status.kind === "already-local"
            ? translator.message("mobile.ui.alreadyLocal")
            : translator.message("mobile.settings.projects.settings.unavailable")}
        </Text>
        <Text className="text-sm leading-normal text-foreground-muted">
          {props.source.status.reason}
        </Text>
      </View>
    </SettingsSection>
  );
}

export function HarnessChatSyncEnvironment(props: {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly projects: ReadonlyArray<EnvironmentProject>;
}) {
  const translator = useMobileInterfaceTranslator();
  const config = useEnvironmentServerConfig(props.environmentId);
  const discoverSources = useAtomCommand(agentSettingsEnvironment.harnessChatSync.sources, {
    reportFailure: false,
  });
  const supported = supportsHarnessChatSync(
    config?.environment.capabilities.harnessChatSyncVersion,
  );
  const [sources, setSources] = useState<ReadonlyArray<HarnessChatSyncSource> | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeSourceId, setActiveSourceId] = useState<HarnessChatSyncSource["id"] | null>(null);
  const requestSequence = useRef(0);
  const activeSource =
    sources?.find((source) => source.id === activeSourceId) ??
    sources?.find((source) => source.status.kind === "supported") ??
    sources?.[0] ??
    null;

  const reload = useCallback(async () => {
    if (!supported) return;
    const sequence = requestSequence.current + 1;
    requestSequence.current = sequence;
    setLoading(true);
    setError(null);
    const result = await discoverSources({ environmentId: props.environmentId, input: {} });
    if (requestSequence.current !== sequence) return;
    setLoading(false);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        setError(
          failureMessage(
            result,
            translator.message("mobile.ui.couldNotDiscoverHarnessChatSources"),
          ),
        );
      }
      return;
    }
    setSources(result.value.sources);
  }, [discoverSources, props.environmentId, supported, translator]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Discover provider chat sources for this environment and invalidate the request on unmount.
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- The source-discovery request owns its loading/error state until the scan settles.
    void reload();
    return () => {
      requestSequence.current += 1;
    };
  }, [reload]);

  if (!supported) return null;

  return (
    <View className="gap-4">
      <View className="gap-1 px-2">
        <Text className="text-xl font-t3-semibold text-foreground">
          {translator.message("mobile.settings.harness.title")}
        </Text>
        <Text className="text-sm leading-normal text-foreground-muted">
          {translator.message("mobile.settings.harness.description", {
            environment: props.environmentLabel,
          })}
        </Text>
      </View>
      {sources === null ? (
        <SettingsSection card title={props.environmentLabel}>
          <Pressable
            accessibilityRole="button"
            disabled={loading}
            onPress={() => void reload()}
            className="items-center gap-2 p-5"
          >
            {loading ? <ActivityIndicator size="small" /> : null}
            <Text className="text-center text-sm text-foreground-muted">
              {error ??
                (loading
                  ? translator.message("mobile.settings.harness.finding")
                  : translator.message("mobile.settings.harness.find"))}
            </Text>
          </Pressable>
        </SettingsSection>
      ) : sources.length === 0 ? (
        <SettingsSection card title={props.environmentLabel}>
          <Text className="p-5 text-center text-sm leading-normal text-foreground-muted">
            {translator.message("mobile.settings.harness.noSources")}
          </Text>
        </SettingsSection>
      ) : activeSource ? (
        <View className="gap-3">
          <View accessibilityRole="tablist" className="flex-row flex-wrap gap-2 px-1">
            {sources.map((source) => {
              const active = source.id === activeSource.id;
              return (
                <Pressable
                  key={source.id}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: active }}
                  onPress={() => setActiveSourceId(source.id)}
                  className={
                    active
                      ? "min-w-36 flex-1 basis-[47%] max-w-[48%] items-center rounded-xl bg-foreground px-4 py-2"
                      : "min-w-36 flex-1 basis-[47%] max-w-[48%] items-center rounded-xl border border-border bg-card px-4 py-2"
                  }
                >
                  <Text
                    numberOfLines={1}
                    className={
                      active ? "font-t3-medium text-screen" : "font-t3-medium text-foreground"
                    }
                  >
                    {source.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          {sources.map((source) => {
            const active = source.id === activeSource.id;
            return (
              <View key={source.id} style={{ display: active ? "flex" : "none" }}>
                <HarnessChatSourceCard
                  environmentId={props.environmentId}
                  source={source}
                  projects={props.projects}
                  active={active}
                  onSynced={() => void reload()}
                />
              </View>
            );
          })}
        </View>
      ) : null}
      {sources !== null ? (
        <Pressable
          accessibilityRole="button"
          disabled={loading}
          onPress={() => void reload()}
          className="self-start px-2 py-1 disabled:opacity-40"
        >
          <Text className="font-t3-medium text-foreground">
            {loading
              ? translator.message("mobile.settings.harness.refreshingSources")
              : translator.message("mobile.settings.harness.refreshSources")}
          </Text>
        </Pressable>
      ) : null}
      <Text className="px-2 text-xs leading-normal text-foreground-muted">
        {translator.message("mobile.settings.harness.safety")}
      </Text>
    </View>
  );
}
