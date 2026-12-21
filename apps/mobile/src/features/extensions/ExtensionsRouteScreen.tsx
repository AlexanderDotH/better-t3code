import {
  extensionInstallInput,
  filterExtensionCatalog,
  type ExtensionFilters,
} from "@t3tools/client-runtime/state/extensions";
import { Image } from "expo-image";
import type { StaticScreenProps } from "@react-navigation/native";
import type {
  EnvironmentId,
  ExtensionPackage,
  ExtensionsCommand,
  ExtensionStatus,
  ThreadId,
} from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { View, type TextInputInstance } from "react-native";

import {
  AndroidScreenScaffold,
  ScreenScaffoldScrollView,
} from "../../components/AndroidScreenScaffold";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Chip } from "../../components/ui/Chip";
import * as Dialog from "../../components/ui/Dialog";
import { ErrorBanner } from "../../components/ui/ErrorBanner";
import { ListRow } from "../../components/ui/ListRow";
import { ListSection } from "../../components/ui/ListSection";
import { ListToggleRow } from "../../components/ui/ListToggleRow";
import { SearchField } from "../../components/ui/SearchField";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { removeDocumentPickerCacheFiles } from "../../lib/composerImages";
import { tryOpenWebLink } from "../../lib/openExternalUrl";
import { beginForegroundHandoff } from "../../lib/foreground-handoff";
import { useStableCallback } from "../../lib/useStableCallback";
import { NativeStackScreenOptions } from "../../native/StackHeader";
import { useThreadShell } from "../../state/entities";
import { useExtensions, type ExtensionsSession } from "../../state/extensions";
import { useDebouncedValue } from "../../state/queries";
import { useWorkspaceEnvironments } from "../../state/workspace";
import { useOpenLinkedThread } from "../threads/useOpenLinkedThread";

import { CatalogFilters, packageSource, Selector } from "./CatalogFilters";
import { ExtensionProjects } from "./ExtensionProjects";
import { GitSources } from "./GitSources";

type Tab = "discover" | "installed" | "sources";

export function ExtensionsRouteScreen({
  route,
}: StaticScreenProps<{ environmentId?: string } | undefined>) {
  const gt = useGT();
  const environments = useWorkspaceEnvironments().filter((item) => item.isEnabled);
  const [picked, setPicked] = useState<string | undefined>(route.params?.environmentId);
  const target =
    picked ?? environments.find((item) => item.connectionState === "connected")?.environmentId;
  if (!picked && target) setPicked(target);
  const id = environments.find(
    (item) => item.environmentId === target && item.connectionState === "connected",
  )?.environmentId;
  const title = gt`Extensions`;
  return (
    <AndroidScreenScaffold title={title}>
      <NativeStackScreenOptions options={{ title }} />
      <ScreenScaffoldScrollView
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
        contentContainerClassName="gap-4"
      >
        <View className="flex-row flex-wrap gap-2">
          {environments.map((item) => (
            <Chip
              key={item.environmentId}
              label={item.environmentLabel || item.environmentId}
              icon="server.rack"
              selected={item.environmentId === target}
              onPress={() => setPicked(item.environmentId)}
            />
          ))}
        </View>
        {id ? (
          <Catalog key={id} environmentId={id} />
        ) : (
          <Text>{gt`Connect to this environment to manage extensions.`}</Text>
        )}
      </ScreenScaffoldScrollView>
    </AndroidScreenScaffold>
  );
}

function Catalog({ environmentId }: { environmentId: EnvironmentId }) {
  const gt = useGT();
  const session = useExtensions(environmentId);
  const [tab, setTab] = useState<Tab>("discover");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const execute = async (command: ExtensionsCommand) => {
    setBusy(true);
    setError(null);
    await session
      .run(command)
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
    setBusy(false);
  };
  const run = async (command: ExtensionsCommand, release?: ExtensionPackage) => {
    if (command.op !== "install") return execute(command);
    const label = session.label || environmentId;
    let input = command;
    let inspected: ExtensionPackage | undefined;
    if (session.supportsGit && command.archive) {
      setBusy(true);
      const reply = await session
        .run({ op: "inspect", archive: command.archive })
        .catch((err: unknown) => {
          setError(err instanceof Error ? err.message : String(err));
          return null;
        });
      setBusy(false);
      if (!reply) return;
      inspected = reply.packages?.[0];
      if (!inspected) {
        setError(gt`Could not import extension`);
        return;
      }
      input = {
        ...extensionInstallInput(inspected),
        digest: inspected.digest,
        archive: command.archive,
      };
    }
    const previous = session.data?.packages.find((item) => item.name === input.name);
    const switching = session.supportsGit && previous && previous.source !== input.source;
    const source = session.data?.gitSources?.find((item) => "git:" + item.id === input.source);
    const sourceLabel = source ? [source.label, source.url].join(" · ") : input.source;
    const detail = (inspected ?? release)?.manifest.permissions;
    const confirmed = switching ? { ...input, replaceSource: previous.source } : input;
    Dialog.confirm({
      title: switching ? gt`Switch source?` : gt`Install on ${{ label }}?`,
      message: [
        [input.name, input.version, sourceLabel, input.commit?.slice(0, 12)]
          .filter(Boolean)
          .join(" · "),
        detail?.length ? [gt`Requested access`, ...detail].join("\n") : undefined,
        switching
          ? [
              label,
              packageSource(previous) + " → " + sourceLabel,
              gt`Switching sources clears saved settings and deactivates the extension in every chat.`,
            ].join("\n")
          : gt`Installing replaces any version with the same package name. Activation requires separate approval.`,
      ]
        .filter(Boolean)
        .join("\n\n"),
      confirmText: switching ? gt`Switch source` : gt`Install`,
      destructive: !!switching,
      onConfirm: () => void execute(confirmed),
    });
  };
  if (!session.supported)
    return <Text>{gt`Update T3 Code on this environment to use extensions.`}</Text>;
  if (!session.enabled)
    return <Text>{gt`You need chat and terminal access to manage extensions.`}</Text>;
  const data = session.data;
  return (
    <>
      <SegmentedControl
        role="tab"
        selected={tab}
        onSelect={setTab}
        options={[
          { value: "discover", label: gt`Discover` },
          { value: "installed", label: gt`Installed` },
          { value: "sources", label: gt`Sources` },
        ]}
      />
      {error || session.error ? <ErrorBanner message={error ?? session.error ?? ""} /> : null}
      {session.error ? <Button label={gt`Retry`} onPress={session.refresh} /> : null}
      {data && tab === "sources" && session.supportsGit ? (
        <GitSources session={session} run={run} busy={busy} />
      ) : null}
      {data && tab === "sources" ? (
        <ListSection
          title={gt`HTTPS catalogs`}
          footer={
            session.supportsGit
              ? gt`Catalogs provide packages alongside npm and the included extensions.`
              : gt`Search includes npm, bundled recommendations and these catalogs.`
          }
        >
          {data.sources.map((source) => (
            <ListRow
              key={source}
              icon="globe"
              label={source}
              detail={gt`Remove`}
              disabled={busy}
              onPress={() =>
                Dialog.confirm({
                  title: gt`Remove catalog?`,
                  message: source,
                  confirmText: gt`Remove`,
                  destructive: true,
                  onConfirm: () =>
                    void run({
                      op: "sources",
                      sources: data.sources.filter((item) => item !== source),
                    }),
                })
              }
            />
          ))}
          <ListRow
            icon="plus"
            label={gt`Add catalog`}
            disabled={busy}
            onPress={() =>
              Dialog.prompt({
                title: gt`Catalog URL`,
                placeholder: "https://…",
                initialValue: "",
                confirmText: gt`Add`,
                onConfirm: (value) =>
                  void run({ op: "sources", sources: [...data.sources, value.trim()] }),
              })
            }
          />
        </ListSection>
      ) : null}
      {data && (tab === "discover" || (tab === "installed" && session.supportsGit)) ? (
        <Discover
          key={tab}
          session={session}
          run={run}
          busy={busy}
          installedTab={tab === "installed"}
        />
      ) : null}
      {data && tab === "installed" && !session.supportsGit ? (
        data.packages.length ? (
          data.packages.map((pkg) => (
            <PackageCard
              key={pkg.digest}
              pkg={pkg}
              status={data.statuses.find((item) => item.name === pkg.name)}
              environmentId={environmentId}
              run={run}
              busy={busy}
              installed
            />
          ))
        ) : (
          <Text>{gt`No installed extensions`}</Text>
        )
      ) : null}
      {busy || (session.isPending && !data) ? (
        <Text className="text-sm text-foreground-muted">{gt`Loading…`}</Text>
      ) : null}
    </>
  );
}

type ManageProps = {
  run: (input: ExtensionsCommand, release?: ExtensionPackage) => Promise<void>;
  busy: boolean;
};

async function pickArchive(run: ManageProps["run"], sizeError: string) {
  const { getDocumentAsync } = await import("expo-document-picker");
  const stop = beginForegroundHandoff();
  const picked = await getDocumentAsync({ multiple: false, copyToCacheDirectory: true }).finally(
    stop,
  );
  const file = picked.assets?.[0];
  if (!file) return;
  try {
    const { File } = await import("expo-file-system");
    const archive = new File(file.uri);
    if (!file.name.toLowerCase().endsWith(".tgz") || (file.size ?? archive.size) > 7_864_320) {
      Dialog.alert(sizeError);
      return;
    }
    await run({ op: "install", archive: await archive.base64() });
  } finally {
    await removeDocumentPickerCacheFiles([file.uri]);
  }
}

function Discover({
  session,
  run,
  busy,
  installedTab,
}: ManageProps & { session: ExtensionsSession; installedTab: boolean }) {
  const gt = useGT();
  const inputRef = useRef<TextInputInstance>(null);
  const [query, setQuery] = useState("");
  const [filters, setFilters] = useState<ExtensionFilters>({});
  const [npmChoice, setNpmChoice] = useState<boolean>();
  const sources = session.data?.gitSources ?? [];
  // If the last Git source vanishes on another device, the current private query stays private.
  if (npmChoice === undefined && sources.length > 0) setNpmChoice(false);
  const includeNpm = npmChoice ?? sources.length === 0;
  const installed = session.data?.packages ?? [];
  const publicQuery = !installedTab && includeNpm;
  const term = useDebouncedValue(publicQuery ? query.trim() : "", 350);
  const [reload, setReload] = useState(0);
  const key = JSON.stringify([
    reload,
    publicQuery,
    term,
    session.data?.sources,
    sources.map((source) => [
      source.id,
      source.commit,
      source.label,
      source.paused,
      source.directory,
    ]),
  ]);
  const [catalog, setCatalog] = useState<{
    key: string;
    results?: readonly ExtensionPackage[];
    error?: string;
  } | null>(null);
  const results = catalog?.key === key ? catalog.results : undefined;
  const error = catalog?.key === key ? catalog.error : undefined;
  const search = useStableCallback((value: string, signal: AbortSignal) =>
    session.run(
      {
        op: "search",
        query: publicQuery ? value : "",
        ...(session.supportsGit ? { includeNpm: publicQuery } : {}),
      },
      signal,
    ),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Cancel stale catalog queries on source, privacy or query changes.
  useEffect(() => {
    const request = new AbortController();
    void search(term, request.signal).then(
      (result) => {
        if (!request.signal.aborted) setCatalog({ key, results: result.packages ?? [] });
      },
      (err: unknown) => {
        if (!request.signal.aborted)
          setCatalog({ key, error: err instanceof Error ? err.message : String(err) });
      },
    );
    return () => request.abort();
  }, [term, key, search]);
  const packages = installedTab ? installed : (results ?? []);
  const visible = session.supportsGit
    ? filterExtensionCatalog(packages, installed, { ...filters, query: query.trim() })
    : packages;
  return (
    <>
      <View className="flex-row">
        <SearchField
          autoFocus={false}
          inputRef={inputRef}
          accessibilityLabel={gt`Search extensions`}
          clearAccessibilityLabel={gt`Clear search`}
          placeholder={gt`Search extensions`}
          value={query}
          onChangeText={setQuery}
        />
      </View>
      {session.supportsGit ? (
        <>
          {!installedTab ? (
            <ListSection>
              <ListToggleRow
                label={gt`Include npm`}
                description={
                  includeNpm
                    ? gt`Including npm sends your search to the public registry.`
                    : gt`Private search`
                }
                value={includeNpm}
                onValueChange={setNpmChoice}
              />
            </ListSection>
          ) : null}
          <CatalogFilters
            items={packages}
            filters={filters}
            setFilters={setFilters}
            installed={installedTab}
          />
          {sources
            .filter((source) => source.error)
            .map((source) => (
              <ErrorBanner key={source.id} message={source.label + " · " + source.error} />
            ))}
        </>
      ) : null}
      {!installedTab ? (
        <View className="flex-row flex-wrap gap-2">
          <Button
            size="compact"
            icon="plus"
            label={gt`Install from npm`}
            disabled={busy}
            onPress={() =>
              Dialog.prompt({
                title: gt`Package name`,
                initialValue: query.trim(),
                confirmText: gt`Install`,
                onConfirm: (name) => void run({ op: "install", source: "npm", name: name.trim() }),
              })
            }
          />
          <Button
            size="compact"
            label={gt`Import .tgz`}
            disabled={busy}
            onPress={() =>
              void pickArchive(run, gt`Choose a .tgz file up to 7.5 MB.`).catch((err: unknown) =>
                Dialog.alert(gt`Import failed`, String(err)),
              )
            }
          />
        </View>
      ) : null}
      {error ? (
        <>
          <ErrorBanner message={error} />
          <Button label={gt`Retry`} onPress={() => setReload(reload + 1)} />
        </>
      ) : null}
      {!installedTab && !results ? (
        error ? null : (
          <Text>{gt`Searching…`}</Text>
        )
      ) : visible.length === 0 ? (
        <Text>
          {installedTab && !installed.length
            ? gt`No installed extensions`
            : gt`No extensions found`}
        </Text>
      ) : (
        visible.map((pkg) => {
          const previous = installed.find((item) => item.name === pkg.name);
          const isInstalled = previous?.source === pkg.source && previous.version === pkg.version;
          const releases = pkg.git
            ? (results ?? []).filter((item) => item.source === pkg.source && item.name === pkg.name)
            : [];
          return (
            <PackageCard
              key={JSON.stringify([pkg.name, pkg.version, pkg.source, pkg.git?.commit])}
              pkg={pkg}
              previous={session.supportsGit ? previous : undefined}
              releases={releases}
              run={run}
              busy={busy}
              installed={isInstalled}
              {...(installedTab && session.environmentId
                ? {
                    environmentId: session.environmentId,
                    projectScoped: session.projectScoped,
                    label: session.label ?? session.environmentId,
                    status: session.data?.statuses.find((item) => item.name === pkg.name),
                  }
                : {})}
            />
          );
        })
      )}
    </>
  );
}

function PackageCard({
  pkg,
  releases = [],
  previous,
  status,
  environmentId,
  projectScoped = false,
  label = "",
  installed,
  run,
  busy,
}: ManageProps & {
  pkg: ExtensionPackage;
  releases?: readonly ExtensionPackage[];
  previous?: ExtensionPackage | undefined;
  status?: ExtensionStatus | undefined;
  environmentId?: EnvironmentId;
  projectScoped?: boolean;
  label?: string;
  installed: boolean;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const [purge, setPurge] = useState(false);
  const name = pkg.name;
  const everywhere = !!status?.projects?.length;
  const [selectedVersion, setSelectedVersion] = useState<string>();
  const selected = releases.find((r) => r.version === selectedVersion) ?? pkg;
  const versions = [...new Set([pkg.version, ...releases.map((r) => r.version)])];
  const selectedInstalled =
    selected === pkg
      ? installed
      : previous?.source === selected.source && previous.version === selected.version;
  const git = selected.git;
  const image = (uri?: string) =>
    uri && /^data:image\/(png|jpeg|webp);base64,/i.test(uri) ? uri : null;
  const icon = image(git?.icon);
  const preview = image(git?.previewImage);
  const homepage = git?.homepage;
  const cardDetail = pkg.update
    ? gt`Update to ${{ version: pkg.update }}`
    : installed
      ? gt`Installed`
      : pkg.version;
  const update =
    pkg.update &&
    (pkg.git ? releases.find((r) => r.version === pkg.update) : { ...pkg, version: pkg.update });
  const install = (item: ExtensionPackage) => void run(extensionInstallInput(item, previous), item);
  return (
    <ListSection>
      <ListRow
        label={git?.title || pkg.manifest.title || name}
        description={packageSource(pkg)}
        detail={cardDetail}
        detailPlacement="below"
        {...(icon
          ? {
              leading: (
                <Image
                  source={{ uri: icon }}
                  cachePolicy="memory"
                  contentFit="contain"
                  style={{ width: 24, height: 24 }}
                />
              ),
            }
          : { icon: "cube" as const })}
        onPress={() => setOpen(!open)}
      />
      {open ? (
        <View className="gap-3 px-4 pb-4">
          <Text selectable className="text-sm text-foreground-muted">
            {[name, selected.version, git?.publisher ?? pkg.publisher, packageSource(pkg)]
              .filter(Boolean)
              .join(" · ")}
          </Text>
          {versions.length > 1 ? (
            <Selector
              label={gt`Version`}
              value={selected.version}
              options={versions.map((v) => [v, v] as const)}
              onChange={setSelectedVersion}
            />
          ) : null}
          <Text>{git?.description || selected.description || name}</Text>
          {git ? (
            <>
              <Text selectable className="text-sm text-foreground-muted">
                {git.url}
                {"\n"}
                {git.path} · {git.commit.slice(0, 12)}
              </Text>
              {git.category || git.tags.length ? (
                <Text className="text-sm text-foreground-muted">
                  {[git.category, ...git.tags].filter(Boolean).join(" · ")}
                </Text>
              ) : null}
              {preview ? (
                <Image
                  source={{ uri: preview }}
                  cachePolicy="memory"
                  contentFit="contain"
                  style={{ height: 180, width: "100%" }}
                  accessibilityLabel={gt`Preview`}
                />
              ) : null}
              {homepage && /^https:\/\//i.test(homepage) ? (
                <Button
                  label={homepage}
                  tone="text"
                  onPress={() => void tryOpenWebLink(homepage)}
                />
              ) : null}
              {git.changelog ? (
                <Text>
                  {gt`Changelog`}
                  {"\n"}
                  {git.changelog}
                </Text>
              ) : null}
            </>
          ) : null}
          {selected.preview ? <Text>{selected.preview}</Text> : null}
          {selected.digest ? (
            <Text selectable className="font-mono text-xs text-foreground-muted">
              {selected.digest}
            </Text>
          ) : null}
          {selected.manifest.permissions.length ? (
            <Text>
              {gt`Requested access`}
              {"\n"}
              {selected.manifest.permissions.join("\n")}
            </Text>
          ) : null}
          {selected.history.length || versions.length > 1 ? (
            <Text>
              {gt`Version history`}
              {"\n"}
              {[...new Set([...versions, ...selected.history])].join(" · ")}
            </Text>
          ) : null}
          {status?.error ? <ErrorBanner message={status.error} /> : null}
          {!selectedInstalled ? (
            <Button
              label={
                previous && previous.source !== selected.source
                  ? gt`Switch source`
                  : pkg.update === selected.version
                    ? gt`Update to ${{ version: selected.version }}`
                    : gt`Install`
              }
              tone="primary"
              disabled={busy}
              onPress={() => install(selected)}
            />
          ) : null}
          {environmentId ? (
            <>
              {pkg.update && update && selectedInstalled ? (
                <Button
                  label={gt`Update to ${{ version: pkg.update }}`}
                  tone="primary"
                  disabled={busy}
                  onPress={() => install(update)}
                />
              ) : null}
              {projectScoped ? (
                <ExtensionProjects
                  environmentId={environmentId}
                  label={label}
                  pkg={pkg}
                  status={status}
                  run={run}
                  busy={busy}
                />
              ) : null}
              {status?.threads.length ? (
                <>
                  <Text className="font-t3-medium">{gt`Active chats`}</Text>
                  {status.threads.map((threadId) => (
                    <ActiveChat key={threadId} environmentId={environmentId} threadId={threadId} />
                  ))}
                </>
              ) : projectScoped ? null : (
                <Text>{gt`Activate this extension from a chat’s menu.`}</Text>
              )}
              {everywhere || status?.threads.length ? (
                <Button
                  label={everywhere ? gt`Deactivate everywhere` : gt`Deactivate in all chats`}
                  disabled={busy}
                  onPress={() =>
                    Dialog.confirm({
                      title: everywhere ? gt`Deactivate everywhere?` : gt`Deactivate in all chats?`,
                      message: pkg.manifest.title,
                      confirmText: gt`Deactivate`,
                      onConfirm: () => void run({ op: "deactivate", name }),
                    })
                  }
                />
              ) : null}
              <ListToggleRow
                label={gt`Delete settings on removal`}
                value={purge}
                onValueChange={setPurge}
              />
              <Button
                tone="danger"
                label={gt`Remove`}
                disabled={busy}
                onPress={() =>
                  Dialog.confirm({
                    title: gt`Remove ${{ name }}?`,
                    message: purge
                      ? gt`This deletes all saved settings for this extension.`
                      : gt`This keeps saved settings for a later installation.`,
                    confirmText: gt`Remove`,
                    destructive: true,
                    onConfirm: () => void run({ op: "uninstall", name, purge }),
                  })
                }
              />
            </>
          ) : null}
        </View>
      ) : null}
    </ListSection>
  );
}

function ActiveChat(props: { environmentId: EnvironmentId; threadId: ThreadId }) {
  const shell = useThreadShell(props);
  const open = useOpenLinkedThread();
  return (
    <ListRow
      icon="text.bubble"
      label={shell?.title ?? props.threadId}
      onPress={() => open(props)}
    />
  );
}
