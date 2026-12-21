import { SettingReset } from "./components/SettingReset";
import { useEnvironmentScope, readEnvironmentScope } from "../../state/session";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import {
  AuthOrchestrationOperateScope,
  type ModelSelection,
  type ServerConfig,
  type ThreadEnvMode,
} from "@t3tools/contracts";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { useGT } from "gt-react-native";
import { useCallback, useMemo, useState } from "react";
import { Alert, Pressable, Share, View } from "react-native";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";

import {
  AndroidScreenScaffold,
  ScreenScaffoldScrollView,
} from "../../components/AndroidScreenScaffold";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { useEnvironmentServerConfig, useProjects } from "../../state/entities";
import { projectEnvironment } from "../../state/projects";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { useWorkspaceState } from "../../state/workspace";
import { ModelSelectionModal, modelSelectionLabel } from "./SettingsAgentEnvironmentsRouteScreen";
import { HarnessChatSyncEnvironment } from "./HarnessChatSyncSettings";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";
import {
  ProjectMemorySettingsCard,
  type ProjectMemoryPreferences,
  type ProjectMemoryViewModel,
} from "./ProjectMemorySettingsCard";
import { useMobileInterfaceTranslator } from "../../localization/useMobileInterfaceTranslator";
import { NativeStackScreenOptions } from "../../native/StackHeader";
import { resolveProjectKnowledgeAccess } from "../project-knowledge/projectKnowledge.logic";

function workspaceModeMessageKey(mode: ThreadEnvMode | null) {
  if (mode === "local") return "mobile.settings.projects.settings.projectDirectory" as const;
  if (mode === "worktree") return "mobile.settings.projects.settings.newWorktree" as const;
  return "mobile.settings.projects.settings.environmentDefault" as const;
}

function supportsProjectSettings(config: ServerConfig | null): boolean {
  return (config?.environment.capabilities.projectSettingsVersion ?? 0) >= 1;
}

function ProjectMemorySettingsController({ project }: { project: EnvironmentProject }) {
  const translator = useMobileInterfaceTranslator();
  const query = useEnvironmentQuery(
    serverEnvironment.projectMemoryView({
      environmentId: project.environmentId,
      input: { projectId: project.id },
    }),
  );
  const updateSettings = useAtomCommand(serverEnvironment.updateProjectMemorySettings);
  const replace = useAtomCommand(serverEnvironment.replaceProjectMemory);
  const importMemory = useAtomCommand(serverEnvironment.importProjectMemory);
  const clear = useAtomCommand(serverEnvironment.clearProjectMemory);
  const [busy, setBusy] = useState(false);
  const viewModel: ProjectMemoryViewModel = query.data
    ? {
        mode: query.data.settings.memoryMode,
        allowAgentWrites: query.data.settings.allowAgentWrites,
        effectivePath: query.data.effectivePath ?? "",
        content: query.data.rawMarkdown,
        status:
          query.data.status === "active" && query.data.storage === "fallback"
            ? "fallback"
            : "ready",
      }
    : {
        mode: "project",
        allowAgentWrites: true,
        effectivePath: "",
        content: "",
        status: "unavailable",
      };
  const run = async (operation: () => Promise<unknown>) => {
    setBusy(true);
    await Promise.resolve()
      .then(operation)
      .finally(() => setBusy(false));
  };
  const target = { environmentId: project.environmentId } as const;

  return (
    <ProjectMemorySettingsCard
      viewModel={viewModel}
      busy={busy || query.isPending}
      onSavePreferences={(preferences: ProjectMemoryPreferences) =>
        run(() =>
          updateSettings({
            ...target,
            input: { projectId: project.id, ...preferences },
          }),
        )
      }
      onSaveContent={(markdown) =>
        run(() => replace({ ...target, input: { projectId: project.id, markdown } }))
      }
      onImport={() => run(() => importMemory({ ...target, input: { projectId: project.id } }))}
      onExport={() =>
        Share.share({
          title: translator.message("settings.projects.memory.filename"),
          message: viewModel.content,
        }).then(() => {})
      }
      onClear={() => run(() => clear({ ...target, input: { projectId: project.id } }))}
    />
  );
}

function ProjectSettingsCard(props: {
  readonly project: EnvironmentProject;
  readonly environmentLabel?: string;
  readonly connected: boolean;
}) {
  const gt = useGT();
  const translator = useMobileInterfaceTranslator();
  const navigation = useNavigation<
    NativeStackNavigationProp<{
      ProjectKnowledge: { readonly environmentId: string; readonly projectId: string };
    }>
  >();
  const config = useEnvironmentServerConfig(props.project.environmentId);
  const updateProject = useAtomCommand(projectEnvironment.update, { reportFailure: false });
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const supported = supportsProjectSettings(config);
  const writable = useEnvironmentScope(props.project.environmentId, AuthOrchestrationOperateScope);
  const locked = !writable || !props.connected || saving;
  const scope = {
    id: JSON.stringify([props.project.environmentId, props.project.id]),
    environment: props.environmentLabel ?? String(props.project.environmentId),
  };
  const knowledgeAccess = config ? resolveProjectKnowledgeAccess(config) : "unsupported";

  const update = useCallback(
    async (patch: {
      readonly checkpointsEnabled?: boolean;
      readonly defaultModelSelection?: ModelSelection | null;
      readonly defaultThreadEnvMode?: ThreadEnvMode | null;
    }) => {
      if (
        !supported ||
        locked ||
        !readEnvironmentScope(props.project.environmentId, AuthOrchestrationOperateScope)
      )
        return;
      setSaving(true);
      const result = await updateProject({
        environmentId: props.project.environmentId,
        input: { projectId: props.project.id, ...patch },
      });
      setSaving(false);
      if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
        const error = squashAtomCommandFailure(result);
        const message =
          error instanceof Error
            ? error.message
            : translator.message("mobile.settings.projects.settings.saveFailed", {
                message: gt`The server did not say why.`,
              });
        Alert.alert(
          translator.message("mobile.settings.projects.settings.updateFailed", { message }),
        );
      }
    },
    [
      gt,
      props.project.environmentId,
      props.project.id,
      locked,
      supported,
      translator,
      updateProject,
    ],
  );

  const chooseWorkspaceMode = useCallback(() => {
    if (!supported || saving) return;
    Alert.alert(translator.message("mobile.settings.projects.settings.workspaceTitle"), undefined, [
      {
        text: translator.message("mobile.settings.projects.settings.environmentDefault"),
        onPress: () => void update({ defaultThreadEnvMode: null }),
      },
      {
        text: translator.message("mobile.settings.projects.settings.projectDirectory"),
        onPress: () => void update({ defaultThreadEnvMode: "local" }),
      },
      {
        text: translator.message("mobile.settings.projects.settings.newWorktree"),
        onPress: () => void update({ defaultThreadEnvMode: "worktree" }),
      },
      {
        text: translator.message("mobile.settings.projects.settings.cancel"),
        style: "cancel",
      },
    ]);
  }, [saving, supported, translator, update]);

  return (
    <View className="gap-2">
      <View className="gap-0.5 px-2">
        <Text className="text-lg font-t3-semibold text-foreground">{props.project.title}</Text>
        {props.environmentLabel ? (
          <Text className="text-sm text-foreground-muted">{props.environmentLabel}</Text>
        ) : null}
        <Text className="text-sm text-foreground-muted" numberOfLines={1}>
          {props.project.workspaceRoot}
        </Text>
      </View>
      <View className="overflow-hidden rounded-[24px] bg-card">
        {!supported ? (
          <Text className="p-4 text-sm leading-normal text-foreground-muted">
            {translator.message("mobile.settings.projects.settings.unsupported")}
          </Text>
        ) : (
          <>
            <SettingsSwitchRow
              disabled={locked}
              icon="clock.arrow.circlepath"
              label={translator.message("mobile.settings.projects.settings.checkpoints")}
              value={props.project.checkpointsEnabled !== false}
              onValueChange={(checkpointsEnabled) => void update({ checkpointsEnabled })}
            />
            {props.project.checkpointsEnabled === false ? (
              <SettingReset
                label={translator.message("mobile.settings.projects.settings.checkpoints")}
                scope={scope}
                disabled={locked}
                onReset={() => void update({ checkpointsEnabled: true })}
              />
            ) : null}
            <Pressable
              accessibilityRole="button"
              disabled={locked || config === null}
              onPress={() => setModelPickerOpen(true)}
              className="flex-row items-center gap-3 border-t border-border-subtle p-4"
            >
              <SymbolView
                name="text.bubble"
                size={21}
                tintColorClassName={"accent-icon"}
                type="monochrome"
                weight="regular"
              />
              <View className="min-w-0 flex-1 gap-0.5">
                <Text className="text-lg text-foreground">
                  {translator.message("mobile.settings.projects.settings.defaultModel")}
                </Text>
                <Text className="text-sm text-foreground-muted">
                  {config
                    ? props.project.defaultModelSelection === null
                      ? translator.message("mobile.settings.projects.settings.environmentDefault")
                      : modelSelectionLabel(config, props.project.defaultModelSelection)
                    : translator.message("mobile.settings.projects.settings.unavailable")}
                </Text>
              </View>
              <SymbolView
                name="chevron.right"
                size={15}
                tintColorClassName={"accent-icon"}
                type="monochrome"
                weight="semibold"
              />
            </Pressable>
            {props.project.defaultModelSelection != null ? (
              <SettingReset
                label={translator.message("mobile.settings.projects.settings.defaultModel")}
                scope={scope}
                disabled={locked}
                onReset={() => void update({ defaultModelSelection: null })}
              />
            ) : null}
            <Pressable
              accessibilityRole="button"
              disabled={locked}
              onPress={chooseWorkspaceMode}
              className="flex-row items-center gap-3 border-t border-border-subtle p-4"
            >
              <SymbolView
                name="arrow.triangle.branch"
                size={21}
                tintColorClassName={"accent-icon"}
                type="monochrome"
                weight="regular"
              />
              <View className="min-w-0 flex-1 gap-0.5">
                <Text className="text-lg text-foreground">
                  {translator.message("mobile.settings.projects.settings.workspaceTitle")}
                </Text>
                <Text className="text-sm text-foreground-muted">
                  {translator.message(
                    workspaceModeMessageKey(props.project.defaultThreadEnvMode ?? null),
                  )}
                </Text>
              </View>
              <SymbolView
                name="chevron.right"
                size={15}
                tintColorClassName={"accent-icon"}
                type="monochrome"
                weight="semibold"
              />
            </Pressable>
            {props.project.defaultThreadEnvMode != null ? (
              <SettingReset
                label={translator.message("mobile.settings.projects.settings.workspaceTitle")}
                scope={scope}
                disabled={locked}
                onReset={() => void update({ defaultThreadEnvMode: null })}
              />
            ) : null}
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ disabled: knowledgeAccess === "unsupported" }}
              disabled={knowledgeAccess === "unsupported"}
              onPress={() =>
                navigation.navigate("ProjectKnowledge", {
                  environmentId: String(props.project.environmentId),
                  projectId: String(props.project.id),
                })
              }
              className="flex-row items-center gap-3 border-t border-border-subtle p-4 disabled:opacity-45"
            >
              <SymbolView
                name="doc.text"
                size={21}
                tintColorClassName={"accent-icon"}
                type="monochrome"
                weight="regular"
              />
              <View className="min-w-0 flex-1 gap-0.5">
                <Text className="text-lg text-foreground">{gt`Project knowledge`}</Text>
                <Text className="text-sm text-foreground-muted">
                  {knowledgeAccess === "unsupported"
                    ? gt`Update T3 Code on this environment to use project knowledge.`
                    : knowledgeAccess === "available"
                      ? gt`Search files, browse folders and review the notes agents saved.`
                      : gt`Turn on Project knowledge in Settings under Better T3 on this environment.`}
                </Text>
              </View>
              <SymbolView
                name="chevron.right"
                size={15}
                tintColorClassName={"accent-icon"}
                type="monochrome"
                weight="semibold"
              />
            </Pressable>
          </>
        )}
      </View>
      <ProjectMemorySettingsController project={props.project} />
      {config ? (
        <ModelSelectionModal
          config={config}
          projectId={props.project.id}
          current={props.project.defaultModelSelection}
          defaultLabel={translator.message("mobile.settings.projects.settings.environmentDefault")}
          visible={modelPickerOpen}
          onClose={() => setModelPickerOpen(false)}
          onSelect={(defaultModelSelection) => void update({ defaultModelSelection })}
        />
      ) : null}
    </View>
  );
}

export function SettingsProjectsRouteScreen() {
  const translator = useMobileInterfaceTranslator();
  const title = translator.message("settings.application.title.importChats");
  const projects = useProjects();
  const { environments } = useWorkspaceState();
  const sortedProjects = useMemo(
    () => [...projects].sort((left, right) => left.title.localeCompare(right.title)),
    [projects],
  );

  return (
    <AndroidScreenScaffold title={title}>
      <NativeStackScreenOptions options={{ title }} />
      <ScreenScaffoldScrollView>
        {environments
          .filter((environment) => environment.connectionState === "connected")
          .map((environment) => (
            <HarnessChatSyncEnvironment
              key={environment.environmentId}
              environmentId={environment.environmentId}
              environmentLabel={environment.environmentLabel}
              projects={projects.filter(
                (project) => project.environmentId === environment.environmentId,
              )}
            />
          ))}
        {sortedProjects.length === 0 ? (
          <SettingsSection title={translator.message("mobile.settings.projects")}>
            <Text className="p-4 text-sm text-foreground-muted">
              {translator.message("mobile.settings.projects.settings.empty")}
            </Text>
          </SettingsSection>
        ) : (
          sortedProjects.map((project) => (
            <ProjectSettingsCard
              key={`${project.environmentId}:${project.id}`}
              project={project}
              connected={environments.some(
                (e) =>
                  e.environmentId === project.environmentId && e.connectionState === "connected",
              )}
              environmentLabel={
                environments.find(
                  (environment) => environment.environmentId === project.environmentId,
                )?.environmentLabel
              }
            />
          ))
        )}
      </ScreenScaffoldScrollView>
    </AndroidScreenScaffold>
  );
}
