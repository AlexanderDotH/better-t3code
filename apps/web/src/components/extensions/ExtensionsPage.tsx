import {
  filterExtensionCatalog,
  extensionInstallInput,
  type ExtensionFilters,
} from "@t3tools/client-runtime/state/extensions";
import { requestConfirmDialog } from "~/confirmDialog";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type {
  EnvironmentId,
  ExtensionPackage,
  ExtensionsCommand,
  ExtensionStatus,
  ThreadId,
} from "@t3tools/contracts";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useGT } from "gt-react";
import {
  ArrowUpRightIcon,
  BlocksIcon,
  BoxIcon,
  GitBranchIcon,
  CheckIcon,
  DownloadIcon,
  FolderIcon,
  GlobeIcon,
  MessageSquareIcon,
  PlusIcon,
  RefreshCwIcon,
  SearchIcon,
  Trash2Icon,
  UploadIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useStableCallback } from "~/hooks/useStableCallback";
import { isElectron } from "~/env";
import * as Base64 from "effect/encoding/Base64";
import { useArchiveImport } from "./useArchiveImport";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { useQuietThreadShell } from "~/state/entities";
import { useEnvironments, usePrimaryEnvironmentId } from "~/state/environments";
import { extensionsEnvironment } from "~/state/extensions";
import { useEnvironmentQuery } from "~/state/query";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../WorkspaceBreadcrumb";
import { WorkspacePageContainer } from "../WorkspacePageContainer";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { Alert, AlertAction, AlertDescription } from "../ui/alert";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogClose,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../ui/empty";
import { Input } from "../ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../ui/input-group";
import { Label } from "../ui/label";
import { NativeSelect } from "../ui/select";
import { SidebarInset } from "../ui/sidebar";
import { Switch } from "../ui/switch";
import { toastManager } from "../ui/toast";
import { ChatExtensionsHost } from "./ChatExtensions";
import { ExtensionProjects } from "./ExtensionProjects";
import { GitSources } from "./GitSources";
import { ExtensionFiltersBar } from "./ExtensionFiltersBar";
import {
  ExtensionInfo,
  ExtensionIcon,
  extensionSourceName,
  usePackageSource,
} from "./ExtensionInfo";
import { useExtensionsAccess, useExtensionsCommand } from "./useExtensions";

type Tab = "discover" | "installed" | "sources";

export function ExtensionsPage() {
  const gt = useGT();
  const { environments, isReady } = useEnvironments();
  const navigate = useNavigate();
  const primary = usePrimaryEnvironmentId();
  const search = useSearch({ from: "/_chat/extensions" });
  const [picked, setPicked] = useState<string | undefined>();
  const target = picked ?? search.environment ?? primary ?? environments[0]?.environmentId;
  const environment = environments.find((item) => item.environmentId === target);
  const { supported, allowed, disabled, gitEnabled, projectScoped } = useExtensionsAccess(
    environment?.environmentId ?? null,
  );
  const viewing = !!(search.thread && search.view && search.environment === target);
  const local = useArchiveImport(
    supported && allowed && !viewing ? environment?.environmentId : undefined,
  );
  return (
    <SidebarInset
      {...local.handlers}
      {...workspaceAreaProps("extensions", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      {local.dragging && (
        <div
          className="pointer-events-none absolute inset-3 z-50 flex flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-primary/60 bg-background/90 backdrop-blur-sm"
          role="status"
        >
          <UploadIcon aria-hidden className="size-7 text-primary" />
          <span className="text-sm font-medium">{gt`Drop a .tgz package to review its permissions`}</span>
          <span className="text-xs text-muted-foreground">{environment?.label || target}</span>
        </div>
      )}
      <div className="window-surface flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        <WorkspacePageHeader
          electron={isElectron}
          className="window-surface relative bg-background"
        >
          <WorkspaceBreadcrumb ariaLabel={gt`Extensions breadcrumb`}>
            <WorkspaceBreadcrumbItem current>
              <h1 className="flex items-center gap-2">
                <BlocksIcon aria-hidden className="size-4 text-icon-muted" />
                {gt`Extensions`}
              </h1>
            </WorkspaceBreadcrumbItem>
          </WorkspaceBreadcrumb>
        </WorkspacePageHeader>
        <div className="topbar-scroll-fade scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto">
          <WorkspacePageContainer width="expanded" className="min-h-full gap-5">
            {environment &&
            supported &&
            allowed &&
            search.thread &&
            search.view &&
            search.environment === target ? (
              <ChatExtensionsHost
                key={JSON.stringify([target, search.thread, search.view])}
                thread={scopeThreadRef(environment.environmentId, search.thread as ThreadId)}
                view={search.view}
                onTerminal={() =>
                  void navigate({
                    to: "/$environmentId/$threadId",
                    params: scopeThreadRef(environment.environmentId, search.thread as ThreadId),
                  })
                }
              />
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 className="text-xl font-semibold">{gt`Extensions`}</h2>
                  <div className="max-w-full">
                    <NativeSelect
                      aria-label={gt`Environment`}
                      value={target ?? ""}
                      onChange={(event) => {
                        local.cancel();
                        setPicked(event.target.value);
                      }}
                    >
                      {!environment && (
                        <option disabled value={target ?? ""}>{gt`Choose an environment`}</option>
                      )}
                      {environments.map((entry) => (
                        <option key={entry.environmentId} value={entry.environmentId}>
                          {entry.label || entry.environmentId}
                        </option>
                      ))}
                    </NativeSelect>
                  </div>
                </div>
                {environment && supported && allowed ? (
                  <Gallery
                    gitEnabled={gitEnabled}
                    projectScoped={projectScoped}
                    local={local}
                    key={environment.environmentId}
                    environmentId={environment.environmentId}
                    label={environment.label || environment.environmentId}
                  />
                ) : (
                  <Empty>
                    <EmptyHeader>
                      <EmptyMedia variant="icon">
                        <BlocksIcon />
                      </EmptyMedia>
                      <EmptyTitle>
                        {!isReady ? gt`Loading…` : gt`Extensions unavailable`}
                      </EmptyTitle>
                      {isReady && (
                        <EmptyDescription>
                          {!environment?.serverConfig
                            ? gt`Connect to the environment to manage extensions.`
                            : !supported
                              ? gt`Update the server to use extensions.`
                              : disabled
                                ? gt`Your administrator disabled extensions on this environment.`
                                : gt`This session needs terminal and chat access to manage extensions.`}
                        </EmptyDescription>
                      )}
                    </EmptyHeader>
                  </Empty>
                )}
              </>
            )}
          </WorkspacePageContainer>
        </div>
      </div>
    </SidebarInset>
  );
}

function Gallery({
  gitEnabled,
  projectScoped,
  environmentId,
  label,
  local,
}: {
  gitEnabled: boolean;
  projectScoped: boolean;
  environmentId: EnvironmentId;
  label: string;
  local: ReturnType<typeof useArchiveImport>;
}) {
  const gt = useGT();
  const list = useEnvironmentQuery(extensionsEnvironment.list({ environmentId, input: {} }));
  const command = useExtensionsCommand(environmentId);
  const [tab, setTab] = useState<Tab>("discover");
  const [query, setQuery] = useState("");
  const [catalog, setCatalog] = useState<readonly ExtensionPackage[]>([]);
  const [searching, setSearching] = useState(false);
  const [searched, setSearched] = useState("");
  const [filters, setFilters] = useState<ExtensionFilters>({});
  const [publicChoice, setPublicSearch] = useState<boolean>();
  const [selected, setSelected] = useState<ExtensionPackage | null>(null);
  const [importing, setImporting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [source, setSource] = useState("");
  const sources = list.data?.sources ?? [];
  const installed = list.data?.packages ?? [];
  const gitSources = list.data?.gitSources ?? [];
  // Removing the last Git source on another client must not make an existing private query public.
  if (publicChoice === undefined && gitSources.length > 0) setPublicSearch(false);
  const publicSearch = publicChoice ?? gitSources.length === 0;
  const includeNpm = !gitEnabled || publicSearch;
  const revision = list.data
    ? JSON.stringify([
        sources,
        gitSources.map(({ id, commit, label, paused, url, directory, branch }) => [
          id,
          commit,
          label,
          paused,
          url,
          directory,
          branch,
        ]),
      ])
    : null;
  const searchSequence = useRef(0);
  const search = useStableCallback(async (text: string, publicNpm: boolean = includeNpm) => {
    const seq = ++searchSequence.current;
    setSearching(true);
    const reply = await command({
      op: "search",
      query: text.trim(),
      ...(gitEnabled ? { includeNpm: publicNpm } : {}),
    });
    if (seq !== searchSequence.current) return;
    setSearching(false);
    if (reply?.packages) {
      const results = reply.packages;
      setCatalog((current) =>
        gitEnabled && text.trim()
          ? [
              ...current.filter((row) => row.source !== "npm"),
              ...results.filter((row) => row.source === "npm"),
            ]
          : results,
      );
      setSearched(text.trim());
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- refresh after a repository sync without submitting the user's draft query
  useEffect(() => {
    if (revision !== null) void search("");
  }, [revision, search]);
  const change = async (input: ExtensionsCommand) => {
    setBusy(true);
    const previous =
      input.op === "install" ? installed.find((pkg) => pkg.name === input.name) : undefined;
    const switchSource = gitEnabled && previous && previous.source !== input.source;
    if (switchSource) {
      const next = catalog.find((pkg) => pkg.name === input.name && pkg.source === input.source);
      const oldLabel = extensionSourceName(previous);
      const newLabel = next
        ? extensionSourceName(next)
        : input.source === "local"
          ? gt`Local archive`
          : input.source;
      const confirmed = await requestConfirmDialog(
        projectScoped
          ? gt`Switch ${{ name: previous.name }} from ${{ from: oldLabel }} to ${{ to: newLabel ?? "" }}? This resets settings and disables the extension everywhere.`
          : gt`Switch ${{ name: previous.name }} from ${{ from: oldLabel }} to ${{ to: newLabel ?? "" }}? This resets settings and disables the extension in every chat.`,
        { variant: "destructive" },
      );
      if (!confirmed) {
        setBusy(false);
        return;
      }
    }
    const reply = await command(
      switchSource ? { ...input, replaceSource: previous.source } : input,
    );
    setBusy(false);
    if (!reply) return;
    setSelected(null);
    setImporting(false);
    if (input.op === "install") {
      local.cancel();
      toastManager.add({
        type: "success",
        title: gt`Installed on ${{ environment: label }}`,
        description: projectScoped
          ? gt`Enable the extension in a project to start using it.`
          : gt`Enable the extension in a chat to start using it.`,
      });
      setFilters({});
      setTab("installed");
    }
    if (input.op === "sources") setSource("");
    if (input.op !== "deactivate") {
      setQuery("");
      if (input.op !== "sources") void search("");
    }
  };
  const available = catalog.filter(
    (pkg) =>
      !pkg.git ||
      gitSources.some(
        (source) => "git:" + source.id === pkg.source && source.commit === pkg.git?.commit,
      ),
  );
  const discover = [
    ...available,
    ...installed.filter(
      (pkg) =>
        (gitEnabled || (pkg.source === "bundled" && !searched)) &&
        !available.some((item) => item.name === pkg.name && item.source === pkg.source),
    ),
  ];
  const inventory = tab === "installed" ? installed : discover;
  const packages = gitEnabled
    ? filterExtensionCatalog(inventory, installed, { ...filters, query })
    : tab === "installed"
      ? installed
      : discover.filter(
          (pkg) => !installed.some((item) => item.name === pkg.name && item.source !== pkg.source),
        );
  const current = installed.find(
    (item) => item.name === selected?.name && item.source === selected.source,
  );
  const statusOf = (pkg: ExtensionPackage) =>
    installed.some((item) => item.name === pkg.name && item.source === pkg.source)
      ? list.data?.statuses.find((item) => item.name === pkg.name)
      : undefined;
  const releases = (pkg: ExtensionPackage) =>
    available.filter((item) => item.name === pkg.name && item.source === pkg.source);
  const latest = (pkg: ExtensionPackage) =>
    available.find((item) => item.name === pkg.name && item.source === pkg.source);
  const searchTerm = gitEnabled ? query.trim() : searched;
  const publicToggle = gitEnabled && (gitSources.length > 0 || publicChoice !== undefined);
  const anyStale = gitSources.some((source) => source.error || source.warnings.length);
  const tabs: Record<Tab, string> = {
    discover: gt`Discover`,
    installed: gt`Installed`,
    sources: gt`Sources`,
  };
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          className="flex flex-wrap gap-1 rounded-xl bg-muted/60 p-1"
          role="group"
          aria-label={gt`Extension categories`}
        >
          {(["discover", "installed", "sources"] as const).map((id) => (
            <Button
              key={id}
              size="sm"
              variant={id === tab ? "outline" : "ghost-muted"}
              aria-pressed={id === tab}
              onClick={() => {
                setTab(id);
                setFilters({});
              }}
            >
              {tabs[id]}
              {id === "installed" && (
                <Badge size="sm" variant="secondary">
                  {installed.length}
                </Badge>
              )}
            </Button>
          ))}
        </div>
        <Button
          variant="outline"
          size="sm"
          disabled={busy || !list.data}
          onClick={() => setImporting(true)}
        >
          <PlusIcon />
          {gt`Install package`}
        </Button>
      </div>
      {list.error && (
        <Alert variant="error">
          <AlertDescription>{list.error}</AlertDescription>
          <AlertAction>
            <Button variant="outline" size="xs" onClick={list.refresh}>{gt`Retry`}</Button>
          </AlertAction>
        </Alert>
      )}
      {gitEnabled && tab === "sources" && list.data && (
        <GitSources sources={gitSources} run={command} />
      )}
      {tab !== "sources" && anyStale && (
        <div
          role="status"
          className="flex items-center justify-between gap-2 rounded-lg border border-warning/30 bg-warning/5 px-3 py-2 text-sm text-warning-foreground"
        >
          {gt`Some repositories have warnings or outdated results.`}
          <Button
            size="sm"
            variant="outline"
            onClick={() => setTab("sources")}
          >{gt`Sources`}</Button>
        </div>
      )}
      {!list.data ? null : tab === "sources" ? (
        <section className="space-y-4">
          <div>
            <h3 className="font-medium">{gt`Team catalogs`}</h3>
            <p className="text-sm text-muted-foreground">{gt`Add an HTTPS catalog to show your team’s packages alongside the included extensions and npm results.`}</p>
          </div>
          <form
            className="flex items-center gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              void change({ op: "sources", sources: [...sources, source.trim()] });
            }}
          >
            <Input
              type="url"
              required
              pattern="https://.+"
              value={source}
              onValueChange={setSource}
              aria-label={gt`Catalog URL`}
              placeholder="https://example.com/extensions.json"
            />
            <Button
              type="submit"
              disabled={!source.trim() || busy || sources.includes(source.trim())}
            >
              <PlusIcon />
              {gt`Add catalog`}
            </Button>
          </form>
          <ul className="divide-y rounded-xl border empty:hidden">
            {sources.map((value) => (
              <li key={value} className="flex items-center gap-2 p-3 text-sm">
                <GlobeIcon className="size-4 shrink-0 text-icon-muted" />
                <span className="flex-1 wrap-anywhere">{value}</span>
                <Button
                  size="icon-sm"
                  variant="ghost-destructive"
                  aria-label={gt`Remove ${{ value }}`}
                  disabled={busy}
                  onClick={() =>
                    void change({
                      op: "sources",
                      sources: sources.filter((item) => item !== value),
                    })
                  }
                >
                  <Trash2Icon />
                </Button>
              </li>
            ))}
          </ul>
        </section>
      ) : (
        <>
          {(tab === "discover" || gitEnabled) && (
            <div className="grid gap-2">
              <form
                className="flex flex-wrap items-center gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (tab === "discover") void search(query);
                }}
              >
                <div className="min-w-0 flex-1 basis-44">
                  <InputGroup>
                    <InputGroupAddon>
                      <SearchIcon />
                    </InputGroupAddon>
                    <InputGroupInput
                      aria-label={gt`Search extensions`}
                      type="search"
                      maxLength={512}
                      placeholder={
                        tab === "installed" || !includeNpm
                          ? gt`Search extensions`
                          : gt`Search npm and catalogs`
                      }
                      value={query}
                      onValueChange={setQuery}
                    />
                  </InputGroup>
                </div>
                {tab === "discover" && publicToggle && (
                  <Label>
                    <Switch
                      checked={publicSearch}
                      onCheckedChange={(next) => {
                        setPublicSearch(next);
                        void search("", next);
                      }}
                      size="sm"
                    />
                    {gt`Include npm`}
                  </Label>
                )}
                {tab === "discover" && (
                  <Button type="submit" variant="outline" disabled={searching}>{gt`Search`}</Button>
                )}
              </form>
              {gitEnabled && (
                <ExtensionFiltersBar
                  catalog={inventory}
                  filters={filters}
                  change={setFilters}
                  installed={tab === "installed"}
                />
              )}
              {tab === "discover" && publicToggle && (
                <p className="text-xs text-muted-foreground">
                  {publicSearch
                    ? gt`Submitting a search also sends your terms to npm.`
                    : gt`Private search. Your terms stay on this server.`}
                </p>
              )}
            </div>
          )}
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-medium">
              {tab === "installed"
                ? gt`Installed on ${{ environment: label }}`
                : searchTerm
                  ? gt`Results for “${{ query: searchTerm }}”`
                  : gt`Recommended extensions`}
            </h3>
            <Button
              size="icon-xs"
              variant="ghost-muted"
              disabled={searching}
              aria-label={gt`Refresh catalog`}
              onClick={() => void search(gitEnabled || tab === "installed" ? "" : query)}
            >
              <RefreshCwIcon />
            </Button>
          </div>
          {!packages.length ? (
            <Empty size="compact">
              <EmptyDescription>
                {searching
                  ? gt`Loading…`
                  : tab === "installed" && !installed.length
                    ? gt`No extensions installed.`
                    : gt`No results found.`}
              </EmptyDescription>
            </Empty>
          ) : (
            <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,17rem),1fr))] gap-4">
              {packages.map((pkg) => (
                <PackageCard
                  key={JSON.stringify([pkg.source, pkg.name])}
                  pkg={pkg}
                  installed={installed.find(
                    (item) => item.name === pkg.name && item.source === pkg.source,
                  )}
                  status={statusOf(pkg)}
                  update={latest(pkg)?.update ?? pkg.update}
                  select={() => setSelected(pkg)}
                />
              ))}
            </ul>
          )}
        </>
      )}
      {(importing || local.state) && (
        <ImportDialog
          busy={busy}
          close={() => {
            local.cancel();
            setImporting(false);
          }}
          install={change}
          local={local}
          label={label}
          projectScoped={projectScoped}
          installed={list.data?.packages}
        />
      )}
      {selected && (
        <PackageDialog
          key={JSON.stringify([selected.source, selected.name, selected.version])}
          pkg={selected}
          versions={releases(selected)}
          previous={installed.find((item) => item.name === selected.name)}
          environmentId={environmentId}
          label={label}
          projectScoped={projectScoped}
          installed={current}
          latest={latest(selected)}
          status={statusOf(selected)}
          close={() => setSelected(null)}
          busy={busy}
          change={change}
        />
      )}
    </>
  );
}

function PackageCard({
  pkg,
  installed,
  status,
  update,
  select,
}: {
  pkg: ExtensionPackage;
  installed: ExtensionPackage | undefined;
  status: ExtensionStatus | undefined;
  update: string | undefined;
  select: () => void;
}) {
  const gt = useGT();
  const source = usePackageSource(extensionSourceName(pkg));
  return (
    <li className="relative flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-card p-4 shadow-xs/5 motion-safe:transition-colors hover:border-input focus-within:ring-2 focus-within:ring-inset focus-within:ring-ring">
      <div className="flex items-start gap-3">
        <ExtensionIcon pkg={pkg} />
        <div className="min-w-0 flex-1">
          <h4 className="truncate text-sm font-medium">
            <button
              type="button"
              className="cursor-pointer outline-none after:absolute after:inset-0"
              onClick={select}
            >
              {pkg.git?.title || pkg.manifest.title || pkg.name}
            </button>
          </h4>
          <p className="truncate text-xs text-muted-foreground">
            {pkg.git?.publisher || pkg.publisher || pkg.name}
          </p>
        </div>
        {installed && <CheckIcon className="size-4 text-success" aria-label={gt`Installed`} />}
      </div>
      <p className="line-clamp-3 text-sm wrap-anywhere text-muted-foreground">
        {pkg.git?.description || pkg.description}
      </p>
      <p className="flex items-center gap-1 text-xs text-muted-foreground">
        {pkg.git ? (
          <GitBranchIcon className="size-3.5 shrink-0" />
        ) : (
          <GlobeIcon className="size-3.5 shrink-0" />
        )}
        <span className="truncate">{source}</span>
      </p>
      <div className="mt-auto flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
        <span className="truncate">{pkg.version}</span>
        {update && <Badge variant="info">{gt`Update available`}</Badge>}
        <span className="ms-auto flex items-center gap-1">
          {status?.error ? (
            <Badge variant="error">{gt`Error`}</Badge>
          ) : status?.projects?.length ? (
            <>
              <FolderIcon className="size-3.5" />
              {status.projects.length}
            </>
          ) : status?.threads.length ? (
            <>
              <MessageSquareIcon className="size-3.5" />
              {status.threads.length}
            </>
          ) : null}
          <ArrowUpRightIcon className="size-3.5" />
        </span>
      </div>
    </li>
  );
}

type Modify = {
  projectScoped: boolean;
  close: () => void;
  busy: boolean;
  change: (input: ExtensionsCommand) => Promise<void>;
};
function ImportDialog({
  close,
  busy,
  install,
  local,
  label,
  projectScoped,
  installed,
}: Pick<Modify, "close" | "busy" | "projectScoped"> & {
  install: Modify["change"];
  local: ReturnType<typeof useArchiveImport>;
  label: string;
  installed: readonly ExtensionPackage[] | undefined;
}) {
  const gt = useGT();
  const [name, setName] = useState("");
  const file = local.state;
  const review = file?.review;
  const previous = review && installed?.find((pkg) => pkg.name === review.pkg.name);
  const submit = () => {
    if (busy || !installed) return;
    if (review) {
      const { name, version, digest } = review.pkg;
      void install({
        op: "install",
        name,
        version,
        digest,
        source: "local",
        archive: Base64.encode(review.bytes),
      });
    } else if (!file && name.trim()) {
      void install({ op: "install", name: name.trim(), source: "npm" });
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogPopup data-extension-import={busy ? undefined : ""}>
        <DialogHeader>
          <DialogTitle>{review ? review.pkg.manifest.title : gt`Install package`}</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          {file ? (
            <>
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <BoxIcon className="size-4 shrink-0" aria-hidden />
                <span className="truncate">{file.filename}</span>
              </div>
              {review ? (
                <>
                  {previous && (
                    <p
                      role="alert"
                      className="rounded-lg border border-warning/30 bg-warning/5 p-3 text-sm text-warning-foreground"
                    >
                      {projectScoped
                        ? gt`This replaces version ${{ version: previous.version }} and disables the extension everywhere.`
                        : gt`This replaces version ${{ version: previous.version }} and disables the extension in all chats.`}
                    </p>
                  )}
                  <ExtensionInfo
                    pkg={review.pkg}
                    environment={label}
                    trust
                    projectScoped={projectScoped}
                  />
                  <p className="text-xs text-muted-foreground">
                    {projectScoped
                      ? gt`The package stays inactive until you enable it in a project.`
                      : gt`The package stays inactive until you enable it in a chat.`}
                  </p>
                </>
              ) : (
                <span role="status" className="text-sm text-muted-foreground">{gt`Loading…`}</span>
              )}
            </>
          ) : (
            <>
              <div className="grid gap-1.5">
                <Label htmlFor="extension-package">{gt`npm package name`}</Label>
                <Input
                  id="extension-package"
                  maxLength={512}
                  font="mono"
                  disabled={busy}
                  value={name}
                  onValueChange={setName}
                />
              </div>
              <div className="grid gap-2 rounded-xl border border-dashed p-4">
                <Label htmlFor="extension-archive">{gt`Drop a .tgz package to review its permissions`}</Label>
                <Input
                  id="extension-archive"
                  nativeInput
                  type="file"
                  disabled={busy}
                  accept=".tgz"
                  onChange={(event) => {
                    const input = event.currentTarget;
                    if (input.files?.length) void local.select(input.files);
                    input.value = "";
                  }}
                />
              </div>
              <p className="text-sm text-muted-foreground">{gt`Installation does not run code. You review permissions before activation.`}</p>
            </>
          )}
        </DialogPanel>
        <DialogFooter>
          <DialogClose
            render={<Button variant="outline" disabled={busy} />}
          >{gt`Cancel`}</DialogClose>
          <Button disabled={busy || !installed || (file ? !review : !name.trim())} onClick={submit}>
            {review ? <UploadIcon /> : <DownloadIcon />}
            {busy ? gt`Installing…` : gt`Install`}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

function ChatLink({
  environmentId,
  threadId,
}: {
  environmentId: EnvironmentId;
  threadId: ThreadId;
}) {
  const ref = scopeThreadRef(environmentId, threadId);
  const shell = useQuietThreadShell(ref);
  return (
    <Link
      className="flex items-center gap-2 py-1 text-sm hover:underline"
      to="/$environmentId/$threadId"
      params={ref}
    >
      <MessageSquareIcon className="size-3.5 shrink-0" />
      <span className="truncate">{shell?.title ?? threadId}</span>
    </Link>
  );
}

function PackageDialog({
  pkg: initial,
  previous,
  versions,
  installed,
  latest,
  status,
  environmentId,
  label,
  projectScoped,
  close,
  busy,
  change,
}: Modify & {
  pkg: ExtensionPackage;
  previous: ExtensionPackage | undefined;
  versions: readonly ExtensionPackage[];
  installed: ExtensionPackage | undefined;
  latest: ExtensionPackage | undefined;
  status: ExtensionStatus | undefined;
  environmentId: EnvironmentId;
  label: string;
}) {
  const gt = useGT();
  const [remove, setRemove] = useState(false);
  const [purge, setPurge] = useState(false);
  const update = latest?.update ?? initial.update;
  // A background sync must not change the commit or permissions being reviewed.
  const [release, setRelease] = useState(() =>
    initial.git && update ? (versions.find((item) => item.version === update) ?? initial) : initial,
  );
  const pkg = release.git ? release : (installed ?? initial);
  const live = versions.some(
    (item) =>
      item.git?.commit === pkg.git?.commit &&
      item.digest === pkg.digest &&
      item.version === pkg.version,
  );
  const canInstall = pkg.git ? live && pkg.version !== installed?.version : !installed || !!update;
  const showPicker = pkg.git && versions.length > 0;
  const isUpdate = !!installed && !!update && (!pkg.git || pkg.version === update);
  const releaseOptions =
    installed && !versions.some((entry) => entry.version === installed.version)
      ? [...versions, installed]
      : versions;
  const image = pkg.git?.previewImage;
  const title = pkg.git?.title || pkg.manifest.title;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!busy && !open) close();
      }}
    >
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>{remove ? gt`Uninstall ${{ name: title }}?` : title}</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          {remove ? (
            <>
              <p className="text-sm">{gt`This stops the extension in all chats on ${{ environment: label }}.`}</p>
              <Label>
                <Switch checked={purge} onCheckedChange={setPurge} />
                {gt`Also delete stored settings and data`}
              </Label>
            </>
          ) : (
            <>
              {showPicker && (
                <div className="flex flex-wrap items-center gap-2">
                  <Label htmlFor="git-package-version">{gt`Version`}</Label>
                  <NativeSelect
                    id="git-package-version"
                    size="sm"
                    value={pkg.version}
                    onChange={(event) => {
                      const value = releaseOptions.find(
                        (item) => item.version === event.target.value,
                      );
                      if (value) setRelease(value);
                    }}
                  >
                    {releaseOptions.map((row) => (
                      <option key={row.version} value={row.version}>
                        {row.version}
                        {row.version === installed?.version ? " · " + gt`Installed` : ""}
                      </option>
                    ))}
                  </NativeSelect>
                </div>
              )}
              <ExtensionInfo pkg={pkg} environment={label} />
              {image && /^data:image\/(png|webp|jpeg|gif);base64,/.test(image) && (
                <img
                  loading="lazy"
                  src={image}
                  alt={title}
                  className="max-h-64 w-full rounded-lg border object-contain"
                />
              )}
              {pkg.git && (
                <div className="flex flex-wrap gap-1">
                  {pkg.git.category && <Badge variant="outline">{pkg.git.category}</Badge>}
                  {pkg.git.tags.map((tag) => (
                    <Badge key={tag} variant="secondary">
                      {tag}
                    </Badge>
                  ))}
                </div>
              )}
              {pkg.git?.changelog && (
                <div className="text-sm">
                  <h3 className="mb-1 font-medium">{gt`Changelog`}</h3>
                  <p className="text-muted-foreground whitespace-pre-wrap wrap-anywhere">
                    {pkg.git.changelog}
                  </p>
                </div>
              )}
              {pkg.git && !live && pkg.version !== installed?.version && (
                <p
                  role="status"
                  className="text-sm text-warning-foreground"
                >{gt`This release has changed. Reopen its details to review it.`}</p>
              )}
              {pkg.preview && (
                <p className="rounded-lg bg-muted/60 p-3 text-sm whitespace-pre-wrap wrap-anywhere">
                  {pkg.preview}
                </p>
              )}
              {pkg.history.length > 0 && (
                <div className="flex flex-wrap items-center gap-1 text-sm">
                  <span className="me-1">{gt`Version history`}</span>
                  {pkg.history.map((version) => (
                    <Badge key={version} variant="outline">
                      {version}
                    </Badge>
                  ))}
                </div>
              )}
              {status?.error && (
                <p className="text-sm wrap-anywhere text-destructive-foreground">{status.error}</p>
              )}
              {installed && projectScoped && (
                <ExtensionProjects
                  environmentId={environmentId}
                  environment={label}
                  pkg={installed}
                  status={status}
                  disabled={busy}
                />
              )}
              {installed && (!projectScoped || !!status?.threads.length) && (
                <div>
                  <h3 className="mb-1 text-sm font-medium">{gt`Active chats`}</h3>
                  {status?.threads.length ? (
                    status.threads.map((id) => (
                      <ChatLink key={id} environmentId={environmentId} threadId={id} />
                    ))
                  ) : (
                    <p className="text-sm text-muted-foreground">{gt`Use the extensions menu in a chat header to enable this package.`}</p>
                  )}
                </div>
              )}
              {isUpdate && update && (
                <p className="text-sm">{gt`Version ${{ update }} requires a new approval before it can run.`}</p>
              )}
            </>
          )}
        </DialogPanel>
        <DialogFooter>
          {remove ? (
            <>
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => setRemove(false)}
              >{gt`Cancel`}</Button>
              <Button
                variant="destructive"
                disabled={busy}
                onClick={() => void change({ op: "uninstall", name: pkg.name, purge })}
              >{gt`Uninstall`}</Button>
            </>
          ) : (
            <>
              {installed && (
                <Button variant="ghost-destructive" disabled={busy} onClick={() => setRemove(true)}>
                  <Trash2Icon />
                  {gt`Uninstall`}
                </Button>
              )}
              {!!(status?.projects?.length || status?.threads.length) && (
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() => void change({ op: "deactivate", name: pkg.name })}
                >
                  {status.projects?.length ? gt`Disable everywhere` : gt`Disable in all chats`}
                </Button>
              )}
              {canInstall && (
                <Button
                  disabled={busy}
                  onClick={() =>
                    void change(
                      extensionInstallInput(
                        !pkg.git && update ? { ...pkg, version: update } : pkg,
                        previous,
                      ),
                    )
                  }
                >
                  <DownloadIcon />
                  {isUpdate ? gt`Update` : gt`Install`}
                </Button>
              )}
            </>
          )}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
