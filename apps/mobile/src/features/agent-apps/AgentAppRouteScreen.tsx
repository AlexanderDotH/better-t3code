import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { resolveAssetUrl } from "@t3tools/client-runtime/state/assets";
import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { AGENT_UI_RECORDS_VERSION, agentAppInitialState } from "@t3tools/shared/agentUiTools";
import type { AgentAppId, AgentAppManifest, EnvironmentId } from "@t3tools/contracts";
import { useFocusEffect, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import * as Option from "effect/Option";
import { useGT } from "gt-react-native";
import { lazy, Suspense, useCallback, useContext, useEffect, useRef, useState } from "react";
import { Platform, View } from "react-native";

import {
  AndroidScreenScaffold,
  ScreenScaffoldScrollView,
} from "../../components/AndroidScreenScaffold";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ErrorBanner } from "../../components/ui/ErrorBanner";
import { NativeStackScreenOptions } from "../../native/StackHeader";
import { agentAppsAtom, agentAppsEnvironment, agentAppsListedAtom } from "../../state/agentApps";
import { serverEnvironment } from "../../state/server";
import { environmentSession } from "../../state/session";
import { agentUiStateStore } from "../agent-ui/agentUiLogic";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  agentAppErrorFix,
  agentAppErrorText,
  createAgentAppArchive,
  createAgentAppTools,
} from "./agentApps.logic";
import { downloadAgentAppFile, pickAndUploadAgentAppFile } from "./agentAppUpload";

// Loads OpenUI and its zod schemas only when an app opens.
const AgentUiView = lazy(() =>
  import("../agent-ui/AgentUiView").then((module) => ({ default: module.AgentUiView })),
);

export type AgentAppRouteParams = {
  readonly environmentId: EnvironmentId;
  readonly appId: AgentAppId;
};

/** The saved app's summary from the live list, and its full manifest read again on each update. */
export function useAgentApp(environmentId: EnvironmentId, appId: AgentAppId) {
  const registry = useContext(RegistryContext);
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const apps = useAtomValue(agentAppsAtom);
  const listed = useAtomValue(agentAppsListedAtom(environmentId));
  const summary =
    apps.find((entry) => entry.environmentId === environmentId && entry.app.id === appId)?.app ??
    null;
  const [manifest, setManifest] = useState<AgentAppManifest | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const summaryMissing = summary === null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the saved document from the environment again whenever the app is updated
  useEffect(() => {
    if (summaryMissing) return;
    let current = true;
    void runAtomCommand(
      registry,
      agentAppsEnvironment.get,
      { environmentId, input: { id: appId } },
      { reportFailure: false },
    ).then((result) => {
      if (!current) return;
      if (result._tag === "Failure") {
        setLoadError(agentAppErrorText(squashAtomCommandFailure(result)));
        return;
      }
      setLoadError(null);
      setManifest(result.value);
    });
    return () => {
      current = false;
    };
  }, [
    registry,
    environmentId,
    appId,
    summaryMissing,
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- An update from chat or Manage changes updatedAt, and the document is read again.
    summary?.updatedAt,
  ]);
  return {
    registry,
    connected: config !== null,
    supported: config?.environment.capabilities.agentAppsVersion !== undefined,
    version: config?.environment.capabilities.agentAppsVersion ?? 0,
    listed,
    summary,
    manifest,
    loadError,
  };
}

/** Tells the files of a document that the screen around it has scrolled. */
function createScrollSource() {
  const listeners = new Set<() => void>();
  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    notify: () => {
      for (const listener of listeners) listener();
    },
  };
}

interface ToolError {
  readonly text: string;
  readonly fix: ReturnType<typeof agentAppErrorFix>;
}

type Props = StaticScreenProps<AgentAppRouteParams>;

export function AgentAppRouteScreen(props: Props) {
  const { environmentId, appId } = props.route.params;
  const gt = useGT();
  const navigation =
    useNavigation<NativeStackNavigationProp<{ SettingsAgentAppManage: AgentAppRouteParams }>>();
  const app = useAgentApp(environmentId, appId);
  const [toolError, setToolError] = useState<ToolError | null>(null);
  const [archiveError, setArchiveError] = useState<ToolError | null>(null);
  const [scroll] = useState(createScrollSource);
  const [generation, setGeneration] = useState(0);
  const stateKey = `app:${environmentId}:${appId}`;
  const title =
    app.summary?.name ?? app.manifest?.name ?? gt({ context: "one saved agent app" })`App`;
  const registry = app.registry;
  const cancel = useAtomCommand(agentAppsEnvironment.cancelAgent);
  const canCancel = useAtomValue(agentAppsEnvironment.cancelAgent.permissionAtom(environmentId));
  const [result, setResult] = useState<{ id: string; text: string } | null>(null);
  const [agentsOpen, setAgentsOpen] = useState(false);
  const agents = app.summary?.agents === true;
  const jobs = app.summary?.jobs ?? [];
  const running = jobs.filter((job) => job.status === "running").length;

  const [{ tools, archive }] = useState(() => {
    const fail = (error: unknown): never => {
      const text = agentAppErrorText(error);
      setToolError({ text, fix: agentAppErrorFix(error) });
      throw new Error(text);
    };
    const version = () =>
      registry.get(serverEnvironment.configValueAtom(environmentId))?.environment.capabilities
        .agentAppsVersion ?? 0;
    const ask = async <W, A, E>(
      command: Parameters<typeof runAtomCommand<W, A, E>>[1],
      input: W,
    ): Promise<A> => {
      const result = await runAtomCommand(registry, command, input, { reportFailure: false });
      if (result._tag === "Failure") throw squashAtomCommandFailure(result);
      return result.value;
    };
    const archive = createAgentAppArchive({
      appId,
      environmentId,
      commands: agentAppsEnvironment,
      version,
      ask,
      fail,
      onFailure: (error) =>
        setArchiveError((shown) => {
          if (error === null) return null;
          const text = agentAppErrorText(error);
          return shown?.text === text ? shown : { text, fix: agentAppErrorFix(error) };
        }),
      resolveUrl: (relativeUrl) => {
        const connection = registry.get(
          environmentSession.preparedConnectionValueAtom(environmentId),
        );
        return Option.isNone(connection)
          ? null
          : resolveAssetUrl(connection.value.httpBaseUrl, relativeUrl);
      },
    });
    const tools = createAgentAppTools({
      appId,
      environmentId,
      commands: agentAppsEnvironment,
      supportsJobs: () => version() >= 3,
      supportsRecords: () => version() >= AGENT_UI_RECORDS_VERSION,
      fail,
      call: (command, input) => ask(command, input).catch(fail),
    });
    return {
      archive,
      tools: {
        ...tools,
        archive: archive.tools.archive,
        archive_do: (args: Record<string, unknown>) => {
          setToolError(null);
          return archive.tools.archive_do(args);
        },
      },
    };
  });
  const shownError = toolError ?? archiveError;

  const reload = () => {
    archive.refresh();
    setToolError(null);
    setArchiveError(null);
    setGeneration(generation + 1);
  };
  const managed = useRef(false);
  const manage = () => {
    managed.current = true;
    navigation.navigate("SettingsAgentAppManage", { environmentId, appId });
  };
  // Manage can clear the app's data or set a missing key, so its queries run again afterwards.
  useFocusEffect(
    useCallback(() => {
      if (!managed.current) return;
      managed.current = false;
      archive.refresh();
      setToolError(null);
      setArchiveError(null);
      setGeneration((value) => value + 1);
    }, [archive]),
  );

  const notice = !app.connected
    ? gt`This environment is not connected. Connect to it to open this app.`
    : !app.supported
      ? gt`Update T3 Code on this environment to open saved apps.`
      : app.summary === null && app.listed
        ? gt`This app was deleted.`
        : null;

  return (
    <AndroidScreenScaffold title={title}>
      <NativeStackScreenOptions options={{ title }} />
      <ScreenScaffoldScrollView
        contentContainerClassName="gap-4"
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets={Platform.OS === "ios"}
        scrollEventThrottle={200}
        onScroll={scroll.notify}
        onMomentumScrollEnd={scroll.notify}
      >
        {notice ? (
          <Text className="py-10 text-center text-sm text-foreground-muted">{notice}</Text>
        ) : (
          <>
            <View className="flex-row flex-wrap items-center gap-2">
              <Button
                label={gt({ context: "verb, runs an app's queries again" })`Reload`}
                icon="arrow.clockwise"
                tone="secondary"
                size="compact"
                disabled={app.manifest === null}
                onPress={reload}
              />
              {agents ? (
                <Button
                  label={
                    running > 0
                      ? gt({
                          context: "button, shows what an app's AI agents did",
                        })`Agents (${{ count: running }})`
                      : gt({ context: "button, shows what an app's AI agents did" })`Agents`
                  }
                  icon="wand.and.stars"
                  tone="secondary"
                  size="compact"
                  accessibilityLabel={
                    agentsOpen ? gt`Hide agent activity` : gt`Show agent activity`
                  }
                  onPress={() => setAgentsOpen(!agentsOpen)}
                />
              ) : null}
              <Button
                label={gt({ context: "verb, opens an app's settings" })`Manage`}
                icon="gearshape"
                tone="secondary"
                size="compact"
                disabled={app.summary === null}
                onPress={manage}
              />
            </View>
            {app.summary?.description ? (
              <Text className="text-sm text-foreground-muted">{app.summary.description}</Text>
            ) : null}
            {agents && agentsOpen && jobs.length === 0 ? (
              <Text className="text-sm text-foreground-muted">
                {gt`This app has not started any agents yet.`}
              </Text>
            ) : null}
            {(agents && agentsOpen ? jobs : []).map((job) => (
              <View key={job.threadId} className="gap-1">
                <View className="flex-row items-center gap-2">
                  <Text className="flex-1 text-sm">
                    {job.title ?? gt`Saved result`} · {new Date(job.startedAt).toLocaleString()}
                  </Text>
                  {job.status === "running" ? (
                    <>
                      <Text className="text-sm text-foreground-muted">{gt`Running`}</Text>
                      {canCancel ? (
                        <Button
                          label={gt`Cancel`}
                          size="compact"
                          tone="secondary"
                          onPress={() =>
                            void cancel({
                              environmentId,
                              input: { id: appId, threadId: job.threadId },
                            })
                          }
                        />
                      ) : null}
                    </>
                  ) : job.status === "cancelled" ? (
                    <Text>{gt`Cancelled`}</Text>
                  ) : job.status !== "failed" ? (
                    <Button
                      size="compact"
                      tone="secondary"
                      label={result?.id === job.threadId ? gt`Hide result` : gt`Show result`}
                      onPress={() => {
                        if (result?.id === job.threadId) setResult(null);
                        else
                          void tools
                            .agent_status({ threadId: job.threadId })
                            .then((answer) =>
                              setResult({
                                id: job.threadId,
                                text:
                                  answer.text ||
                                  ("error" in answer && answer.error) ||
                                  gt`No result available.`,
                              }),
                            )
                            .catch(() => undefined);
                      }}
                    />
                  ) : null}
                </View>
                {job.error ? <ErrorBanner message={job.error} /> : null}
                {result?.id === job.threadId ? (
                  <Text selectable className="text-sm">
                    {result.text}
                  </Text>
                ) : null}
              </View>
            ))}
            {shownError ? (
              <View className="gap-2">
                <ErrorBanner message={shownError.text} />
                {shownError.fix ? (
                  <View className="self-start">
                    <Button
                      label={
                        shownError.fix === "credentials"
                          ? gt`Add credentials`
                          : shownError.fix === "permissions"
                            ? gt`Open permissions`
                            : gt({ context: "verb, opens an app's settings" })`Manage`
                      }
                      tone="secondary"
                      size="compact"
                      onPress={manage}
                    />
                  </View>
                ) : null}
              </View>
            ) : null}
            {app.loadError ? <ErrorBanner message={app.loadError} /> : null}
            {app.manifest && !app.loadError ? (
              <Suspense fallback={null}>
                <AgentUiView
                  key={`${app.manifest.updatedAt}:${generation}`}
                  document={app.manifest.document}
                  streaming={false}
                  initialState={agentAppInitialState(
                    app.manifest.document,
                    agentUiStateStore.read(stateKey),
                    app.summary?.jobs,
                  )}
                  onStateUpdate={(state) => agentUiStateStore.write(stateKey, state)}
                  tools={tools}
                  media={archive.media}
                  scroll={scroll.subscribe}
                  onPress={archive.refresh}
                  inertMarkdown={app.manifest.permissions.includes("archive")}
                  uploader={(options) =>
                    pickAndUploadAgentAppFile(registry, environmentId, appId, options)
                  }
                  downloader={(name) =>
                    downloadAgentAppFile(
                      registry,
                      environmentId,
                      appId,
                      {
                        name,
                        mimeType: /\.zip$/i.test(name)
                          ? "application/zip"
                          : "application/octet-stream",
                      },
                      new AbortController().signal,
                    )
                  }
                  continueDisabledReason={gt`Buttons that talk to the agent work in apps on web and desktop.`}
                />
              </Suspense>
            ) : null}
          </>
        )}
      </ScreenScaffoldScrollView>
    </AndroidScreenScaffold>
  );
}
