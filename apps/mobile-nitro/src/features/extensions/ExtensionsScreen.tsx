import { useAtomValue } from "@effect/atom-react";
import {
  extensionInstallInput,
  filterExtensionCatalog,
  type ExtensionFilters,
} from "@t3tools/client-runtime/state/extensions";
import type {
  EnvironmentId,
  ExtensionPackage,
  ExtensionsCommand,
  ExtensionStatus,
  ScopedThreadRef,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { msg } from "gt-i18n";
import { useEffect, useState } from "react";
import { Image, View } from "nitro-ui-renderer";
import { useRoute } from "nitro-ui-navigation";

import { m as resolve, useMessages } from "../../i18n/messages.ts";
import type { DetailRoutes } from "../../routes.ts";
import { sendExtensionCommand, useExtensions } from "../../state/extensions.ts";
import { environmentThreadShells } from "../../state/threads.ts";
import { GroupedRow, GroupedSection } from "../../ui/Grouped.tsx";
import { NavigationBar } from "../../ui/NavigationBar.tsx";
import { ScrollPage } from "../../ui/ScrollPage.tsx";
import { SegmentedControl } from "../../ui/SegmentedControl.tsx";
import { OpenLink } from "../../ui/OpenLink.tsx";
import { RemoteImage, imageLoaderFor } from "../../ui/RemoteImage.tsx";
import { useTheme } from "../../ui/theme.ts";
import { chooseOption, confirmAction, prompt, showAlert } from "../../ui/uikit.ts";
import { settingsTargetsAtom } from "../settings/EnvironmentPicker.tsx";
import { ActionRow, FieldRow, Note, TextBlock, ToggleRow } from "../settings/controls.tsx";
import { GitSources, type Run } from "./GitSources.tsx";
import { CatalogFilters, packageSource } from "./CatalogFilters.tsx";
import { confirmActivation, ExtensionProjects, useExtensionProject } from "./ExtensionProjects.tsx";
import { pickExtensionArchive } from "./extensionFiles.ts";
import { ExtensionControls } from "./ThreadExtensions.tsx";

export function ThreadExtensionsScreen() {
  const ref = useRoute().params as DetailRoutes["ThreadExtensions"];
  return <ExtensionsScreen thread={ref} />;
}

type ScreenProps = { readonly thread?: DetailRoutes["ThreadExtensions"] };

export function ExtensionsScreen(props: ScreenProps) {
  const m = useMessages();
  const theme = useTheme();
  const targets = useAtomValue(settingsTargetsAtom);
  const [chosen, setChosen] = useState<EnvironmentId>();
  const selected = props.thread?.environmentId ?? chosen ?? targets[0]?.environmentId;
  // A disconnect must not retarget an open installer to another machine.
  if (!props.thread && !chosen && selected) setChosen(selected);
  const target = targets.find((item) => item.environmentId === selected);
  return (
    <>
      <NavigationBar title={{ text: m(msg("Extensions")), subtitle: target?.label }} />
      <ScrollPage
        gap={16}
        paddingHorizontal={16}
        paddingTop={14}
        paddingBottom={28}
        background={theme.screen}
      >
        {props.thread === undefined && (targets.length > 1 || !target) ? (
          <GroupedSection>
            <GroupedRow
              icon="desktopcomputer"
              title={target?.label ?? m(msg("Select a connected environment."))}
              chevron={targets.length > 0}
              disabled={targets.length === 0}
              onPress={async () => {
                const option = await chooseOption(
                  m(msg("Environment")),
                  targets.map((item) => ({ title: item.label, selected: target === item })),
                );
                const choice = targets[option];
                if (choice) setChosen(choice.environmentId);
              }}
            />
          </GroupedSection>
        ) : null}
        {target ? (
          <View layout={{ gap: 16 }}>
            <Gallery
              key={target.environmentId}
              environmentId={target.environmentId}
              label={target.label}
              thread={props.thread}
            />
          </View>
        ) : (
          <Note>{m(msg("Connect to the environment to manage its extensions."))}</Note>
        )}
      </ScrollPage>
    </>
  );
}

type Tab = "installed" | "discover" | "sources";
type Target = ScreenProps & { readonly environmentId: EnvironmentId; readonly label: string };

function Gallery(props: Target) {
  const m = useMessages();
  const { thread, environmentId } = props;
  const access = useExtensions(environmentId, thread?.threadId);
  const project = useExtensionProject(thread, access.projectScoped);
  const current = useAtomValue(access.subscription);
  const [tab, setTab] = useState<Tab>(thread ? "installed" : "discover");
  const [selected, setSelected] = useState(thread?.name);
  const [working, setWorking] = useState(false);
  const [filters, setFilters] = useState<ExtensionFilters>({});
  const run: Run = async (command, done) => {
    if (working) return;
    setWorking(true);
    try {
      const result = await sendExtensionCommand(environmentId, command);
      done?.(result);
    } catch (error) {
      void showAlert(
        m(msg("Extension request failed.")),
        error instanceof Error ? error.message : m(msg("Try again.")),
      );
    } finally {
      setWorking(false);
    }
  };
  if (!access.supported) return <Note>{m(msg("Update this server to use extensions."))}</Note>;
  if (!access.allowed) return <Note>{m(msg("This session cannot manage extensions."))}</Note>;
  if (AsyncResult.isFailure(current))
    return <Note tone="danger">{m(msg("Could not load extensions."))}</Note>;
  if (!AsyncResult.isSuccess(current)) return <Note>{m(msg("Loading extensions…"))}</Note>;
  const { packages, statuses, sources, gitSources = [] } = current.value;
  const installedRows = access.gitSupported
    ? filterExtensionCatalog(packages, packages, filters)
    : packages;
  const sourceKey = JSON.stringify([
    sources,
    gitSources.map((item) => [
      item.id,
      item.commit,
      item.label,
      item.paused,
      item.url,
      item.directory,
      item.branch,
    ]),
  ]);
  const selectedPackage = packages.find((item) => item.name === selected);
  const selectedStatus = statuses.find((item) => item.name === selected);
  const installed = () => {
    setTab("installed");
    setSelected(undefined);
  };
  if (selectedPackage && tab === "installed")
    return (
      <>
        <GroupedSection>
          <ActionRow icon="chevron.left" title={m(msg("All extensions"))} onPress={installed} />
        </GroupedSection>
        <InstalledDetails
          key={selectedPackage.digest}
          {...props}
          pkg={selectedPackage}
          status={selectedStatus}
          project={project}
          projectScoped={access.projectScoped}
          run={run}
          working={working}
          close={installed}
        />
      </>
    );
  return (
    <>
      <SegmentedControl<Tab>
        options={[
          { value: "discover", label: m(msg("Discover")) },
          { value: "installed", label: m(msg("Installed")) },
          { value: "sources", label: m(msg("Sources")) },
        ]}
        selected={tab}
        onSelect={setTab}
      />
      {tab === "discover" ? (
        <Discover
          key={access.gitSupported ? "v2" : "v1"}
          {...props}
          run={run}
          working={working}
          installed={packages}
          onInstalled={installed}
          gitSupported={access.gitSupported}
          hasGit={gitSources.length > 0}
          sourceKey={sourceKey}
        />
      ) : tab === "sources" ? (
        <>
          {access.gitSupported ? (
            <GitSources sources={gitSources} run={run} working={working} />
          ) : null}
          <Sources sources={sources} run={run} working={working} />
        </>
      ) : (
        <>
          <Note>
            {project
              ? m(
                  msg`Extensions you activate apply to all chats in “${{ project: project.name }}”.`,
                )
              : thread
                ? m(msg("Activate extensions for this chat only."))
                : access.projectScoped
                  ? m(msg("Open an installed package to activate it in a project."))
                  : m(msg("Open Extensions in a chat to activate an installed package."))}
          </Note>
          {packages.length === 0 ? <Note>{m(msg("No extensions installed."))}</Note> : null}
          {access.gitSupported && packages.length > 0 ? (
            <>
              <GroupedSection>
                <FieldRow
                  defaultValue={filters.query ?? ""}
                  placeholder={m(msg("Search extensions"))}
                  onChange={(query) => setFilters({ ...filters, query })}
                />
              </GroupedSection>
              <CatalogFilters
                items={packages}
                filters={filters}
                setFilters={setFilters}
                installedOnly
              />
              {!installedRows.length ? <Note>{m(msg("No matching extensions."))}</Note> : null}
            </>
          ) : null}
          {installedRows.map((pkg) => {
            const status = statuses.find((item) => item.name === pkg.name);
            return (
              <GroupedSection key={pkg.name}>
                <GroupedRow
                  icon={status?.pending ? "exclamationmark.shield" : "cube"}
                  title={pkg.git?.title ?? pkg.manifest.title}
                  subtitle={[
                    packageSource(pkg),
                    status?.error ??
                      (status?.pending ? m(msg("Approval required")) : status?.title) ??
                      pkg.git?.description ??
                      pkg.description,
                  ]
                    .filter(Boolean)
                    .join("\n")}
                  accessory={<PackageIcon pkg={pkg} />}
                  detail={status?.active ? m(msg("Active")) : pkg.version}
                  chevron
                  onPress={() => setSelected(pkg.name)}
                />
                {pkg.update ? (
                  <ActionRow
                    icon="arrow.down.circle"
                    title={m(msg`Update to ${{ version: pkg.update }}`)}
                    disabled={working}
                    onPress={() => setSelected(pkg.name)}
                  />
                ) : null}
              </GroupedSection>
            );
          })}
          <GroupedSection>
            <ActionRow
              icon="arrow.clockwise"
              title={m(msg("Check for updates"))}
              busy={working}
              busyTitle={m(msg("Checking…"))}
              onPress={() => void run({ op: "search", query: "" })}
            />
          </GroupedSection>
        </>
      )}
    </>
  );
}

function safeImage(uri?: string) {
  return uri && /^data:image\/(?:png|jpe?g|webp|gif);base64,/i.test(uri) ? uri : undefined;
}

function PackageIcon({ pkg }: { readonly pkg: ExtensionPackage }) {
  const url = safeImage(pkg.git?.icon);
  return url ? <RemoteImage url={url} size={32} cornerRadius={7} /> : null;
}

function PackageDetails({ pkg }: { readonly pkg: ExtensionPackage }) {
  const m = useMessages();
  const git = pkg.git;
  const preview = safeImage(git?.previewImage);
  const homepage = git?.homepage && URL.canParse(git.homepage) ? new URL(git.homepage) : null;
  return (
    <>
      <TextBlock
        title={git?.title ?? pkg.manifest.title}
        lines={[
          git?.description ?? pkg.description,
          pkg.name + "@" + pkg.version,
          git?.publisher ?? pkg.publisher,
          packageSource(pkg),
          git?.url,
          git?.path,
          git?.commit,
          [git?.category, ...(git?.tags ?? [])].filter(Boolean).join(" · "),
        ]}
      />
      {preview ? (
        <Image image={imageLoaderFor(preview)} resizeMode="contain" layout={{ height: 165 }} />
      ) : null}
      {homepage && homepage.protocol === "https:" && !homepage.username && !homepage.password ? (
        <View layout={{ padding: 16 }}>
          <OpenLink url={homepage.href} />
        </View>
      ) : null}
      {git?.changelog ? <TextBlock title={m(msg("Changelog"))} lines={[git.changelog]} /> : null}
      {pkg.preview ? <TextBlock title={m(msg("Preview"))} lines={[pkg.preview]} /> : null}
      {pkg.manifest.permissions.length ? (
        <TextBlock title={m(msg("System access"))} lines={pkg.manifest.permissions} />
      ) : null}
      {pkg.manifest.contributes.length ? (
        <TextBlock title={m(msg("Contributions"))} lines={[pkg.manifest.contributes.join(" · ")]} />
      ) : null}
      {pkg.history.length ? (
        <TextBlock title={m(msg("Version history"))} lines={pkg.history} />
      ) : null}
      {pkg.digest ? <TextBlock title={m(msg("Checksum"))} lines={[pkg.digest]} /> : null}
    </>
  );
}

function ChatName({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const shell = useAtomValue(environmentThreadShells.threadShellAtom(threadRef));
  return <GroupedRow icon="text.bubble" title={shell?.title || threadRef.threadId} />;
}

function InstalledDetails(
  props: Target & {
    readonly pkg: ExtensionPackage;
    readonly status?: ExtensionStatus;
    readonly project: ReturnType<typeof useExtensionProject>;
    readonly projectScoped: boolean;
    readonly working: boolean;
    readonly run: Run;
    readonly close: () => void;
  },
) {
  const { pkg, status, thread, project, projectScoped, working, run, label } = props;
  const m = useMessages();
  const name = pkg.name;
  const everywhere = !!status?.projects?.length;
  const target = thread && {
    threadId: thread.threadId,
    ...(project ? { projectId: project.id } : {}),
  };
  const activate = async () => {
    if (target && (await confirmActivation(m, pkg, label, project?.name)))
      await run({ op: "activate", name, digest: pkg.digest, ...target });
  };
  return (
    <>
      {thread && status?.active ? (
        <ExtensionControls threadRef={thread} pkg={pkg} status={status} />
      ) : null}
      <GroupedSection>
        {target ? (
          status?.active ? (
            <ActionRow
              icon="pause"
              title={
                project ? m(msg("Deactivate in this project")) : m(msg("Deactivate in this chat"))
              }
              disabled={working}
              onPress={() => void run({ op: "deactivate", name, ...target })}
            />
          ) : (
            <ActionRow
              icon="play"
              title={project ? m(msg("Activate in this project")) : m(msg("Activate in this chat"))}
              disabled={working}
              onPress={() => void activate()}
            />
          )
        ) : null}
        {status?.error && !status.active ? (
          <TextBlock lines={[status.error]} tone="danger" />
        ) : null}
        <PackageDetails pkg={pkg} />
      </GroupedSection>
      {projectScoped && !thread ? (
        <ExtensionProjects
          environmentId={props.environmentId}
          label={label}
          pkg={pkg}
          status={status}
          run={run}
          working={working}
        />
      ) : null}
      {status?.threads.length ? (
        <GroupedSection title={m(msg("Active chats"))}>
          {status.threads.map((threadId) => (
            <ChatName key={threadId} threadRef={{ environmentId: props.environmentId, threadId }} />
          ))}
        </GroupedSection>
      ) : null}
      {everywhere || status?.threads.length ? (
        <GroupedSection>
          <ActionRow
            icon="pause"
            title={everywhere ? m(msg("Deactivate everywhere")) : m(msg("Deactivate in all chats"))}
            disabled={working}
            onPress={async () => {
              if (
                await confirmAction({
                  title: everywhere
                    ? m(msg("Deactivate everywhere?"))
                    : m(msg("Deactivate in all chats?")),
                  message: pkg.manifest.title,
                  actionTitle: m(msg("Deactivate")),
                })
              )
                await run({ op: "deactivate", name });
            }}
          />
        </GroupedSection>
      ) : null}
      <GroupedSection>
        {pkg.update ? (
          <ActionRow
            icon="arrow.down.circle"
            title={m(msg`Update to ${{ version: pkg.update }}`)}
            disabled={working}
            onPress={async () => {
              if (pkg.git) {
                await run({ op: "search", query: "", includeNpm: false }, (result) => {
                  const exact = result.packages?.find(
                    (item) =>
                      item.name === pkg.name &&
                      item.source === pkg.source &&
                      item.version === pkg.update &&
                      item.git,
                  );
                  if (!exact) {
                    void showAlert(
                      m(msg("Could not load extensions.")),
                      m(msg("Check for updates")),
                    );
                    return;
                  }
                  void confirmPackage(exact, pkg, label).then((ok) => {
                    if (ok) void run(extensionInstallInput(exact, pkg));
                  });
                });
                return;
              }
              if (
                await confirmAction({
                  title: m(msg("Update extension?")),
                  message: m(msg("This update requires new approval before it can run.")),
                  actionTitle: m(msg("Update")),
                })
              ) {
                await run({ op: "install", name, source: pkg.source, version: pkg.update });
              }
            }}
          />
        ) : null}
        <ActionRow
          icon="trash"
          title={m(msg("Remove extension"))}
          disabled={working}
          onPress={async () => {
            const choice = await showAlert(
              m(msg("Remove extension?")),
              m(msg`This removes ${{ name }} from all chats on ${{ label }}.`),
              [
                { title: m(msg("Cancel")), style: "cancel" },
                { title: m(msg("Keep settings")) },
                { title: m(msg("Delete settings")), style: "destructive" },
              ],
            );
            if (choice === 1 || choice === 2)
              await run({ op: "uninstall", name, purge: choice === 2 }, props.close);
          }}
        />
      </GroupedSection>
    </>
  );
}

function Sources({
  sources,
  run,
  working,
}: {
  readonly sources: readonly string[];
  readonly run: Run;
  readonly working: boolean;
}) {
  const m = useMessages();
  return (
    <GroupedSection
      title={m(msg("HTTPS catalogs"))}
      footer={m(msg("Catalogs provide packages alongside npm and the included extensions."))}
    >
      {sources.map((source) => (
        <GroupedRow
          key={source}
          icon="trash"
          title={source}
          disabled={working}
          onPress={async () => {
            if (
              await confirmAction({
                title: m(msg("Remove catalog?")),
                message: source,
                actionTitle: m(msg("Remove")),
                destructive: true,
              })
            )
              await run({ op: "sources", sources: sources.filter((item) => item !== source) });
          }}
        />
      ))}
      <ActionRow
        title={m(msg("Add catalog"))}
        icon="plus"
        disabled={working}
        onPress={async () => {
          const source = (
            await prompt({
              title: m(msg("HTTPS catalog URL")),
              initialValue: "https://",
              confirmText: m(msg("Add")),
            })
          )?.trim();
          if (source && !sources.includes(source))
            await run({ op: "sources", sources: [...sources, source] });
        }}
      />
    </GroupedSection>
  );
}

function confirmPackage(
  pkg: ExtensionPackage,
  previous: ExtensionPackage | undefined,
  label: string,
) {
  const switching = previous && previous.source !== pkg.source;
  return confirmAction({
    title: switching ? resolve(msg("Switch source?")) : resolve(msg`Install on ${{ label }}?`),
    message: [
      switching ? label : undefined,
      pkg.name + "@" + pkg.version,
      switching ? [packageSource(previous), packageSource(pkg)].join(" → ") : packageSource(pkg),
      pkg.git?.url,
      pkg.git?.commit,
      pkg.digest,
      pkg.git?.changelog,
      ...pkg.manifest.permissions,
      switching
        ? resolve(
            msg(
              "Switching sources resets this extension’s settings and deactivates it in all chats.",
            ),
          )
        : resolve(
            msg(
              "Installing replaces any version with the same package name. Activation requires separate approval.",
            ),
          ),
    ]
      .filter(Boolean)
      .join("\n"),
    actionTitle: switching ? resolve(msg("Switch source")) : resolve(msg("Install")),
    destructive: !!switching,
  });
}

function Discover(
  props: Target & {
    readonly run: Run;
    readonly working: boolean;
    readonly installed: readonly ExtensionPackage[];
    readonly onInstalled: () => void;
    readonly gitSupported: boolean;
    readonly hasGit: boolean;
    readonly sourceKey: string;
  },
) {
  const m = useMessages();
  const { environmentId, run, working, label, gitSupported, hasGit, sourceKey } = props;
  const [search, setSearch] = useState("");
  const [includeNpm, setIncludeNpm] = useState<boolean>();
  const [request, setRequest] = useState<{ query: string; includeNpm?: boolean }>({ query: "" });
  const [catalog, setCatalog] = useState<{
    sourceKey: string;
    items: readonly ExtensionPackage[];
  }>();
  const items = catalog?.sourceKey === sourceKey ? catalog.items : undefined;
  const [error, setError] = useState<string>();
  const [expanded, setExpanded] = useState<string>();
  const [filters, setFilters] = useState<ExtensionFilters>({});
  // Removing the final Git source from another device must never opt a private query into npm.
  if (hasGit && includeNpm === undefined) setIncludeNpm(false);
  const publicSearch = includeNpm ?? !hasGit;
  useEffect(() => {
    let current = true;
    const sendToNpm = publicSearch && request.includeNpm !== false;
    const input: ExtensionsCommand = {
      op: "search",
      query: gitSupported && !sendToNpm ? "" : request.query,
      ...(gitSupported ? { includeNpm: sendToNpm } : {}),
    };
    void sendExtensionCommand(environmentId, input).then(
      (result) => {
        if (current) {
          setError(undefined);
          setCatalog({ sourceKey, items: result.packages ?? [] });
        }
      },
      (e: unknown) => {
        if (current) setError(e instanceof Error ? e.message : String(e));
      },
    );
    return () => {
      current = false;
    };
  }, [environmentId, request, sourceKey, gitSupported, publicSearch]);
  const install = async (input: ExtensionsCommand, summary: string, pkg?: ExtensionPackage) => {
    const prior = props.installed.find((item) => item.name === input.name);
    const switching = gitSupported && prior && prior.source !== input.source;
    const approved = pkg
      ? await confirmPackage(pkg, prior, label)
      : await confirmAction({
          title: switching ? m(msg("Switch source?")) : m(msg`Install on ${{ label }}?`),
          message: [
            summary,
            switching
              ? [
                  label,
                  packageSource(prior) + " → " + input.source,
                  m(
                    msg(
                      "Switching sources resets this extension’s settings and deactivates it in all chats.",
                    ),
                  ),
                ].join("\n")
              : m(
                  msg(
                    "Installing replaces any version with the same package name. Activation requires separate approval.",
                  ),
                ),
          ].join("\n"),
          actionTitle: switching ? m(msg("Switch source")) : m(msg("Install")),
          destructive: !!switching,
        });
    if (approved)
      await run(switching ? { ...input, replaceSource: prior.source } : input, props.onInstalled);
  };
  const rows =
    items && gitSupported
      ? filterExtensionCatalog(items, props.installed, { ...filters, query: request.query })
      : items;
  return (
    <>
      <GroupedSection>
        <FieldRow
          defaultValue={search}
          placeholder={m(msg("Search extensions"))}
          onChange={setSearch}
        />
        {gitSupported ? (
          <ToggleRow
            title={m(msg("Include npm"))}
            description={
              publicSearch
                ? m(msg("Including npm sends your search to the public registry."))
                : m(msg("Private search"))
            }
            value={publicSearch}
            onChange={(enabled) => {
              setIncludeNpm(enabled);
              setError(undefined);
              if (!enabled) {
                setRequest({ query: search.trim(), includeNpm: false });
                setCatalog(undefined);
                setExpanded(undefined);
              }
            }}
          />
        ) : null}
        <ActionRow
          title={publicSearch ? m(msg("Search catalogs and npm")) : m(msg("Private search"))}
          icon="magnifyingglass"
          disabled={working}
          onPress={() => {
            setExpanded(undefined);
            setError(undefined);
            setCatalog(undefined);
            setRequest({ query: search.trim(), includeNpm: publicSearch });
          }}
        />
      </GroupedSection>
      {gitSupported ? (
        <CatalogFilters items={items ?? []} filters={filters} setFilters={setFilters} />
      ) : null}
      <GroupedSection>
        <ActionRow
          title={m(msg("Install from npm"))}
          icon="tray.and.arrow.down"
          disabled={working}
          onPress={async () => {
            const name = (
              await prompt({
                title: m(msg("npm package name")),
                initialValue: "",
                confirmText: m(msg("Continue")),
              })
            )?.trim();
            if (name) await install({ op: "install", source: "npm", name }, name);
          }}
        />
        <ActionRow
          title={m(msg("Import .tgz"))}
          icon="doc"
          disabled={working}
          onPress={async () => {
            try {
              const picked = await pickExtensionArchive();
              if (!picked) return;
              const { archive } = picked;
              if (!gitSupported) {
                await install({ op: "install", archive, source: "local" }, picked.name);
                return;
              }
              const pkg = (await sendExtensionCommand(environmentId, { op: "inspect", archive }))
                .packages?.[0];
              if (!pkg) throw new Error(m(msg("Could not import extension")));
              await install(
                {
                  op: "install",
                  archive,
                  source: "local",
                  name: pkg.name,
                  version: pkg.version,
                  digest: pkg.digest,
                },
                picked.name,
                pkg,
              );
            } catch (e) {
              void showAlert(
                m(msg("Could not import extension")),
                e instanceof Error ? e.message : m(msg("Try again.")),
              );
            }
          }}
        />
      </GroupedSection>
      {error ? (
        <Note tone="danger">{error}</Note>
      ) : rows === undefined ? (
        <Note>{m(msg("Searching…"))}</Note>
      ) : rows.length === 0 ? (
        <Note>{m(msg("No matching extensions."))}</Note>
      ) : null}
      {rows?.map((row) => {
        const id = JSON.stringify([row.source, row.name]);
        const open = expanded === id;
        const previous = props.installed.find((item) => item.name === row.name);
        return (
          <CatalogEntry
            key={JSON.stringify([id, row.git?.commit, row.version])}
            row={row}
            previous={previous}
            open={open}
            working={working}
            onToggle={() => setExpanded(open ? undefined : id)}
            releases={
              open && row.git
                ? (items?.filter((item) => item.source === row.source && item.name === row.name) ??
                  [])
                : []
            }
            onInstall={(pkg) =>
              void install(
                gitSupported
                  ? extensionInstallInput(pkg, previous)
                  : { op: "install", name: pkg.name, version: pkg.version, source: pkg.source },
                [pkg.name + "@" + pkg.version, pkg.source].join("\n"),
                gitSupported ? pkg : undefined,
              )
            }
          />
        );
      })}
    </>
  );
}

function CatalogEntry({
  row,
  previous,
  open,
  working,
  onToggle,
  releases,
  onInstall,
}: {
  readonly row: ExtensionPackage;
  readonly previous?: ExtensionPackage;
  readonly open: boolean;
  readonly working: boolean;
  readonly onToggle: () => void;
  readonly releases: readonly ExtensionPackage[];
  readonly onInstall: (pkg: ExtensionPackage) => void;
}) {
  const m = useMessages();
  const [chosen, setChosen] = useState<string>();
  const pkg =
    (open && chosen ? releases.find((release) => release.version === chosen) : undefined) ?? row;
  const sameSource = previous?.source === pkg.source;
  const installed =
    sameSource && previous.version === pkg.version && (!pkg.git || pkg.digest === previous.digest);
  return (
    <GroupedSection>
      <GroupedRow
        title={pkg.git?.title ?? pkg.manifest.title}
        subtitle={[packageSource(pkg), pkg.git?.description ?? pkg.description]
          .filter(Boolean)
          .join("\n")}
        icon="cube"
        accessory={<PackageIcon pkg={pkg} />}
        detail={installed ? m(msg("Installed")) : pkg.version}
        chevron={!open}
        onPress={onToggle}
      />
      {open && releases.length > 1 ? (
        <GroupedRow
          title={m(msg("Version"))}
          detail={pkg.version}
          icon="clock"
          chevron
          disabled={working}
          onPress={async () => {
            const index = await chooseOption(
              m(msg("Version history")),
              releases.map((item) => ({
                title: item.version,
                selected: item.version === pkg.version,
              })),
            );
            if (releases[index]) setChosen(releases[index].version);
          }}
        />
      ) : null}
      {open ? <PackageDetails pkg={pkg} /> : null}
      {open && !installed ? (
        <ActionRow
          title={
            previous && !sameSource
              ? m(msg("Switch source"))
              : sameSource && pkg.update === pkg.version
                ? m(msg("Update"))
                : m(msg("Install"))
          }
          icon="tray.and.arrow.down"
          disabled={working}
          onPress={() => onInstall(pkg)}
        />
      ) : null}
    </GroupedSection>
  );
}
