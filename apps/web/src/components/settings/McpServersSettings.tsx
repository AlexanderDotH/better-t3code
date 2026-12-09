import { msg, useMessages } from "gt-react";
import { m, type MessageResolver } from "../../i18n/messages";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import { useEnvironmentScope } from "~/state/session";
import type {
  AgentImportSource,
  McpProviderRouting,
  McpRuntimeAction,
  McpRuntimeServerDetailsResult,
  McpRuntimeServerKey,
  McpSecretValue,
  McpServerDefinition,
  McpServerId,
  McpServerScope,
  LegacyMcpServerTransport as McpServerTransport,
  ProviderInstanceId,
} from "@t3tools/contracts";
import { mcpRuntimeSelectorKey, mcpRuntimeServerDetailsKey } from "@t3tools/client-runtime/mcp";
import { useSettingsCommand, useSettingsMutation } from "./useSettingsMutation";
import * as Cause from "effect/Cause";
import {
  CopyIcon,
  FileJsonIcon,
  PlusIcon,
  RefreshCwIcon,
  Trash2Icon,
  UploadIcon,
} from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";

import { ensureLocalApi } from "../../localApi";
import { useInterfaceTranslator } from "../../hooks/useInterfaceTranslator";
import {
  useEnvironment,
  useEnvironmentProviders,
  usePrimaryEnvironmentId,
} from "../../state/environments";
import { useProjects, useServerConfigs } from "../../state/entities";
import { agentSettingsEnvironment } from "../../state/agentSettings";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomQueryRunner } from "../../state/use-atom-query-runner";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import { cn } from "../../lib/utils";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import { toastManager } from "../ui/toast";
import { McpProviderWorkspace } from "./McpProviderWorkspace";
import { ExtensionStoreButton } from "../mcp-workspace/ExtensionStore";
import { McpScopeFilterControls } from "./McpScopeFilterControls";
import {
  type McpConfiguredServerView,
  type McpRuntimeDetailsTarget,
  mcpRuntimeContextId,
  mergeNativeMcpServers,
  toMcpRuntimeContextView,
  toMcpRuntimeServerView,
} from "../mcp-management/mcpManagementView";
import { useMcpManagementRuntime } from "../mcp-management/mcpManagementRuntime";
import { deriveMcpManagementSummary } from "../mcp-management/mcpManagementSummary";
import {
  deriveMcpProviderTabs,
  mcpInstallationTargets,
  isMcpServerEnabledForProvider,
  mcpMutationToastPresentation,
  type McpSettingsSearch,
} from "./McpServersSettings.logic";
import { requireSettingsEnvironment, resolveSettingsEnvironmentId } from "./settingsEnvironment";
import { SettingsPageContainer, SettingsSection } from "./settingsLayout";

const MCP_ENV_EXAMPLE = "GITHUB_TOKEN";
const MCP_HEADER_EXAMPLE = "Authorization";

const MCP_ID_PATTERN = /^[a-zA-Z][a-zA-Z0-9_-]*$/;
const MCP_ENV_NAME_PATTERN = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
const MCP_HEADER_NAME_PATTERN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const MCP_HTTP_URL_PATTERN = /^https?:\/\/.+/i;
const EMPTY_CURSOR_JSON = '{\n  "mcpServers": {}\n}';

export type ScopeFilter = McpServerScope;
export type ExportScope = "all" | McpServerScope;
export type EditorMode = "create" | "edit";

export interface ProjectOption {
  readonly key: string;
  readonly id: EnvironmentProject["id"];
  readonly cwd: string;
  readonly name: string;
  readonly environmentId: EnvironmentProject["environmentId"];
}

export interface SecretEntryDraft {
  readonly rowId: string;
  readonly key: string;
  readonly value: string;
  readonly sensitive: boolean;
  readonly valueRedacted: boolean;
}

let nextSecretEntryDraftId = 0;

function newSecretEntryDraft(input?: Partial<Omit<SecretEntryDraft, "rowId">>): SecretEntryDraft {
  nextSecretEntryDraftId += 1;
  return {
    rowId: `mcp-secret-entry-${nextSecretEntryDraftId}`,
    key: input?.key ?? "",
    value: input?.value ?? "",
    sensitive: input?.sensitive ?? false,
    valueRedacted: input?.valueRedacted ?? false,
  };
}

export interface McpServerDraft {
  readonly id: string;
  readonly name: string;
  readonly enabled: boolean;
  readonly providerRouting: McpProviderRouting;
  readonly scope: McpServerScope;
  readonly projectKey: string;
  readonly transport: McpServerTransport;
  readonly command: string;
  readonly argsText: string;
  readonly cwd: string;
  readonly url: string;
  readonly env: ReadonlyArray<SecretEntryDraft>;
  readonly headers: ReadonlyArray<SecretEntryDraft>;
}

function projectOptionKey(project: EnvironmentProject): string {
  return `${project.environmentId}:${project.id}`;
}

function projectOptions(projects: ReadonlyArray<EnvironmentProject>): ReadonlyArray<ProjectOption> {
  return projects.map((project) => ({
    key: projectOptionKey(project),
    id: project.id,
    cwd: project.workspaceRoot,
    name: project.title,
    environmentId: project.environmentId,
  }));
}

function normalizeServerId(value: string): string {
  const normalized = value
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "");
  const prefixed = /^[a-zA-Z]/.test(normalized) ? normalized : `mcp_${normalized}`;
  return (prefixed || "mcp_server").slice(0, 96);
}

function uniqueServerId(baseName: string, existingIds: ReadonlySet<string>): string {
  const base = normalizeServerId(baseName);
  let candidate = base;
  let suffix = 2;
  while (existingIds.has(candidate)) {
    const nextSuffix = `_${suffix}`;
    candidate = `${base.slice(0, 96 - nextSuffix.length)}${nextSuffix}`;
    suffix += 1;
  }
  return candidate;
}

function secretEntriesFromMap(
  values: Record<string, McpSecretValue>,
): ReadonlyArray<SecretEntryDraft> {
  return Object.entries(values)
    .toSorted(([left], [right]) => left.localeCompare(right))
    .map(([key, value]) =>
      newSecretEntryDraft({
        key,
        value: value.value,
        sensitive: value.sensitive,
        valueRedacted: value.valueRedacted === true,
      }),
    );
}

function secretEntriesToMap(
  entries: ReadonlyArray<SecretEntryDraft>,
): Record<string, McpSecretValue> {
  return Object.fromEntries(
    entries
      .map((entry) => ({
        key: entry.key.trim(),
        value: entry.value,
        sensitive: entry.sensitive,
        valueRedacted: entry.valueRedacted,
      }))
      .filter((entry) => entry.key.length > 0)
      .map((entry) => [
        entry.key,
        {
          value: entry.value,
          sensitive: entry.sensitive,
          ...(entry.sensitive && entry.valueRedacted ? { valueRedacted: true } : {}),
        } satisfies McpSecretValue,
      ]),
  );
}

function clearRedactedSecretEntries(
  entries: ReadonlyArray<SecretEntryDraft>,
): ReadonlyArray<SecretEntryDraft> {
  return entries.map((entry) =>
    entry.sensitive && entry.valueRedacted ? { ...entry, value: "", valueRedacted: false } : entry,
  );
}

function findServerProjectKey(
  server: McpServerDefinition | null,
  projects: ReadonlyArray<ProjectOption>,
): string {
  if (!server) return projects[0]?.key ?? "";
  return (
    projects.find((project) => project.cwd === server.projectCwd)?.key ??
    projects.find((project) => project.id === server.projectId)?.key ??
    projects[0]?.key ??
    ""
  );
}

function emptyDraft(
  projects: ReadonlyArray<ProjectOption>,
  providerInstanceId?: ProviderInstanceId | string,
): McpServerDraft {
  return {
    id: "",
    name: "",
    enabled: true,
    providerRouting: providerInstanceId
      ? { mode: "selected", instanceIds: [providerInstanceId as ProviderInstanceId] }
      : { mode: "all" },
    scope: "global",
    projectKey: projects[0]?.key ?? "",
    transport: "stdio",
    command: "",
    argsText: "",
    cwd: "",
    url: "",
    env: [],
    headers: [],
  };
}

function draftFromServer(
  server: McpServerDefinition,
  projects: ReadonlyArray<ProjectOption>,
): McpServerDraft {
  const base = {
    id: server.id,
    name: server.name,
    enabled: server.enabled,
    providerRouting: server.providerRouting,
    scope: server.scope,
    projectKey: findServerProjectKey(server, projects),
  };

  if (server.transport === "stdio") {
    return {
      ...base,
      transport: "stdio",
      command: server.command,
      argsText: server.args.join("\n"),
      cwd: server.cwd ?? "",
      url: "",
      env: secretEntriesFromMap(server.env),
      headers: [],
    };
  }

  return {
    ...base,
    transport: server.transport,
    command: "",
    argsText: "",
    cwd: "",
    url: server.url,
    env: [],
    headers: secretEntriesFromMap(server.headers),
  };
}

function duplicateDraftFromServer(
  server: McpServerDefinition,
  projects: ReadonlyArray<ProjectOption>,
  existingIds: ReadonlySet<string>,
): McpServerDraft {
  const draft = draftFromServer(server, projects);
  const name = `${draft.name} Copy`;
  return {
    ...draft,
    id: uniqueServerId(name, existingIds),
    name,
    env: clearRedactedSecretEntries(draft.env),
    headers: clearRedactedSecretEntries(draft.headers),
  };
}

function selectedProject(
  draft: Pick<McpServerDraft, "projectKey">,
  projects: ReadonlyArray<ProjectOption>,
): ProjectOption | null {
  return projects.find((project) => project.key === draft.projectKey) ?? projects[0] ?? null;
}

function draftToServer(
  draft: McpServerDraft,
  projects: ReadonlyArray<ProjectOption>,
): McpServerDefinition {
  const id = (draft.id.trim() || normalizeServerId(draft.name)) as McpServerId;
  const project = selectedProject(draft, projects);
  const base = {
    id,
    name: draft.name.trim(),
    enabled: draft.enabled,
    providerRouting: draft.providerRouting,
    scope: draft.scope,
    ...(draft.scope === "project" && project
      ? { projectId: project.id, projectCwd: project.cwd }
      : {}),
  };

  if (draft.transport === "stdio") {
    return {
      ...base,
      transport: "stdio",
      command: draft.command.trim(),
      args: draft.argsText
        .split("\n")
        .map((arg) => arg.trim())
        .filter((arg) => arg.length > 0),
      ...(draft.cwd.trim() ? { cwd: draft.cwd.trim() } : {}),
      env: secretEntriesToMap(draft.env),
    };
  }

  return {
    ...base,
    transport: draft.transport,
    url: draft.url.trim(),
    headers: secretEntriesToMap(draft.headers),
  };
}

function validateSecretEntries(
  entries: ReadonlyArray<SecretEntryDraft>,
  pattern: RegExp,
  label: string,
): string | null {
  const seen = new Set<string>();
  for (const entry of entries) {
    const key = entry.key.trim();
    if (!key && !entry.value.trim()) continue;
    if (!key) return `${label} names are required.`;
    if (!pattern.test(key)) return `${key} is not a valid ${label.toLowerCase()} name.`;
    if (seen.has(key)) return `${key} is duplicated.`;
    seen.add(key);
  }
  return null;
}

function validateDraft(input: {
  readonly draft: McpServerDraft;
  readonly mode: EditorMode;
  readonly originalId: string | null;
  readonly existingIds: ReadonlySet<string>;
  readonly projects: ReadonlyArray<ProjectOption>;
}): string | null {
  const id = input.draft.id.trim() || normalizeServerId(input.draft.name);
  if (!input.draft.name.trim()) return m(msg("Name is required."));
  if (!MCP_ID_PATTERN.test(id))
    return m(msg("Identifier must start with a letter and use letters, numbers, '_' or '-'."));
  if (id.length > 96) return m(msg("Identifier must be 96 characters or less."));
  if ((input.mode === "create" || id !== input.originalId) && input.existingIds.has(id)) {
    return `MCP server '${id}' already exists.`;
  }
  if (
    input.draft.providerRouting.mode === "selected" &&
    input.draft.providerRouting.instanceIds.length === 0
  ) {
    return m(msg("Select at least one provider account, or enable this server for all accounts."));
  }
  if (input.draft.scope === "project" && !selectedProject(input.draft, input.projects)) {
    return m(msg("Select a project."));
  }
  if (input.draft.transport === "stdio") {
    if (!input.draft.command.trim()) return m(msg("Command is required."));
    return validateSecretEntries(input.draft.env, MCP_ENV_NAME_PATTERN, "Environment variable");
  }
  if (!MCP_HTTP_URL_PATTERN.test(input.draft.url.trim())) {
    return m(msg("URL must start with http:// or https://."));
  }
  return validateSecretEntries(input.draft.headers, MCP_HEADER_NAME_PATTERN, "Header");
}

function updateSecretEntry(
  entries: ReadonlyArray<SecretEntryDraft>,
  index: number,
  patch: Partial<SecretEntryDraft>,
): ReadonlyArray<SecretEntryDraft> {
  return entries.map((entry, currentIndex) =>
    currentIndex === index ? { ...entry, ...patch } : entry,
  );
}

function removeSecretEntry(
  entries: ReadonlyArray<SecretEntryDraft>,
  index: number,
): ReadonlyArray<SecretEntryDraft> {
  return entries.filter((_, currentIndex) => currentIndex !== index);
}

function transportLabel(transport: McpServerTransport): string {
  switch (transport) {
    case "stdio":
      return "stdio";
    case "sse":
      return "SSE";
    case "http":
      return "HTTP";
  }
}

function serverSummary(server: McpServerDefinition): string {
  if (server.transport === "stdio") {
    return [server.command, ...server.args].join(" ");
  }
  return server.url;
}

function serverSecretCount(server: McpServerDefinition): number {
  return server.transport === "stdio"
    ? Object.keys(server.env).length
    : Object.keys(server.headers).length;
}

function scopeLabel(server: McpServerDefinition, resolve: MessageResolver): string {
  if (server.scope === "global") return resolve(msg("Global"));
  return server.projectCwd ?? server.projectId ?? resolve(msg("Project"));
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

function SecretEntriesEditor(props: {
  readonly label: string;
  readonly entries: ReadonlyArray<SecretEntryDraft>;
  readonly namePlaceholder: string;
  readonly onChange: (entries: ReadonlyArray<SecretEntryDraft>) => void;
}) {
  const translate = useInterfaceTranslator().message;
  return (
    <div className="grid gap-2">
      <div className="flex items-center justify-between gap-2">
        <Label>{props.label}</Label>
        <Button
          size="xs"
          variant="outline"
          onClick={() => props.onChange([...props.entries, newSecretEntryDraft()])}
        >
          <PlusIcon className="size-3.5" />
          {translate("settings.mcp.editor.add")}
        </Button>
      </div>
      {props.entries.length === 0 ? (
        <div className="rounded-lg border border-dashed px-3 py-2 text-muted-foreground text-xs">
          {translate("settings.mcp.editor.emptyValues")}
        </div>
      ) : (
        <div className="space-y-2">
          {props.entries.map((entry, index) => (
            <div
              key={entry.rowId}
              className="grid gap-2 rounded-lg border bg-background/40 p-2 sm:grid-cols-[minmax(0,0.8fr)_minmax(0,1fr)_auto_auto] sm:items-center"
            >
              <Input
                value={entry.key}
                placeholder={props.namePlaceholder}
                onChange={(event) =>
                  props.onChange(
                    updateSecretEntry(props.entries, index, { key: event.currentTarget.value }),
                  )
                }
              />
              <Input
                value={entry.value}
                type={entry.sensitive ? "password" : "text"}
                placeholder={translate(
                  entry.valueRedacted
                    ? "settings.mcp.editor.storedSecret"
                    : "settings.mcp.editor.value",
                )}
                onChange={(event) =>
                  props.onChange(
                    updateSecretEntry(props.entries, index, {
                      value: event.currentTarget.value,
                      valueRedacted: false,
                    }),
                  )
                }
              />
              <label className="flex items-center gap-2 text-muted-foreground text-xs">
                <Switch
                  checked={entry.sensitive}
                  onCheckedChange={(checked) =>
                    props.onChange(
                      updateSecretEntry(props.entries, index, {
                        sensitive: Boolean(checked),
                        valueRedacted: checked ? entry.valueRedacted : false,
                      }),
                    )
                  }
                />
                {translate("settings.mcp.editor.sensitive")}
              </label>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={translate("settings.mcp.editor.removeValue", {
                  name: entry.key || props.label,
                })}
                onClick={() => props.onChange(removeSecretEntry(props.entries, index))}
              >
                <Trash2Icon className="size-4" />
              </Button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function McpServerEditorDialog(props: {
  readonly open: boolean;
  readonly mode: EditorMode;
  readonly draft: McpServerDraft;
  readonly projects: ReadonlyArray<ProjectOption>;
  readonly providers: ReturnType<typeof deriveMcpProviderTabs>;
  readonly isSaving: boolean;
  readonly error: string | null;
  readonly onDraftChange: (draft: McpServerDraft) => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly onSave: () => void;
}) {
  const translate = useInterfaceTranslator().message;
  const project = selectedProject(props.draft, props.projects);
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogPopup className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {translate(
              props.mode === "edit"
                ? "settings.mcp.editor.editTitle"
                : "settings.mcp.editor.newTitle",
            )}
          </DialogTitle>
          <DialogDescription>{translate("settings.mcp.editor.description")}</DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="grid gap-2">
              <Label>{translate("settings.mcp.editor.name")}</Label>
              <Input
                value={props.draft.name}
                placeholder={translate("settings.mcp.editor.namePlaceholder")}
                onChange={(event) =>
                  props.onDraftChange({ ...props.draft, name: event.currentTarget.value })
                }
              />
            </div>
            <div className="grid gap-2">
              <Label>{translate("settings.mcp.editor.identifier")}</Label>
              <Input
                value={props.draft.id}
                placeholder={normalizeServerId(props.draft.name || "github")}
                onChange={(event) =>
                  props.onDraftChange({ ...props.draft, id: event.currentTarget.value })
                }
              />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
            <div className="grid gap-2">
              <Label>{translate("settings.mcp.editor.scope")}</Label>
              <Select
                value={props.draft.scope}
                onValueChange={(value) =>
                  props.onDraftChange({
                    ...props.draft,
                    scope: (value ?? "global") as McpServerScope,
                  })
                }
              >
                <SelectTrigger>
                  <SelectValue>
                    {translate(
                      props.draft.scope === "global"
                        ? "settings.mcp.editor.global"
                        : "settings.mcp.editor.project",
                    )}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  <SelectItem value="global">{translate("settings.mcp.editor.global")}</SelectItem>
                  <SelectItem value="project">
                    {translate("settings.mcp.editor.project")}
                  </SelectItem>
                </SelectPopup>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label>{translate("settings.mcp.editor.project")}</Label>
              <Select
                value={project?.key}
                disabled={props.draft.scope !== "project" || props.projects.length === 0}
                onValueChange={(value) =>
                  props.onDraftChange({ ...props.draft, projectKey: value ?? "" })
                }
              >
                <SelectTrigger>
                  <SelectValue>
                    {project?.name ?? translate("settings.mcp.editor.noProject")}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  {props.projects.map((option) => (
                    <SelectItem key={option.key} value={option.key}>
                      {option.name}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>
            <label className="flex h-8 items-center gap-2 text-muted-foreground text-xs sm:h-7">
              <Switch
                checked={props.draft.enabled}
                onCheckedChange={(checked) =>
                  props.onDraftChange({ ...props.draft, enabled: Boolean(checked) })
                }
              />
              {translate("settings.mcp.editor.enabled")}
            </label>
          </div>

          <div className="grid gap-2">
            <div className="flex items-center justify-between gap-3">
              <Label>{translate("settings.mcp.editor.enableFor")}</Label>
              <label className="flex items-center gap-2 text-muted-foreground text-xs">
                <Checkbox
                  checked={props.draft.providerRouting.mode === "all"}
                  onCheckedChange={(checked) => {
                    if (checked) {
                      props.onDraftChange({
                        ...props.draft,
                        providerRouting: { mode: "all" },
                      });
                      return;
                    }
                    props.onDraftChange({
                      ...props.draft,
                      providerRouting: { mode: "selected", instanceIds: [] },
                    });
                  }}
                />
                {translate("settings.mcp.editor.allAccounts")}
              </label>
            </div>
            {props.draft.providerRouting.mode === "selected" ? (
              <div className="grid gap-2 rounded-lg border border-border/60 bg-background/35 p-3 sm:grid-cols-2">
                {props.providers.map((provider) => {
                  const selected =
                    props.draft.providerRouting.mode === "selected"
                      ? props.draft.providerRouting.instanceIds.some(
                          (instanceId) => instanceId === provider.instanceId,
                        )
                      : true;
                  return (
                    <label key={provider.instanceId} className="flex items-center gap-2 text-xs">
                      <Checkbox
                        checked={selected}
                        onCheckedChange={(checked) => {
                          if (props.draft.providerRouting.mode !== "selected") return;
                          const next = new Set(props.draft.providerRouting.instanceIds);
                          if (checked) next.add(provider.instanceId as ProviderInstanceId);
                          else next.delete(provider.instanceId as ProviderInstanceId);
                          props.onDraftChange({
                            ...props.draft,
                            providerRouting: { mode: "selected", instanceIds: [...next] },
                          });
                        }}
                      />
                      <span className="truncate">{provider.label}</span>
                    </label>
                  );
                })}
              </div>
            ) : (
              <p className="text-muted-foreground text-xs">
                {translate("settings.mcp.editor.allProvidersDescription")}
              </p>
            )}
          </div>

          <div className="grid gap-2">
            <Label>{translate("settings.mcp.editor.transport")}</Label>
            <Select
              value={props.draft.transport}
              onValueChange={(value) =>
                props.onDraftChange({
                  ...props.draft,
                  transport: (value ?? "stdio") as McpServerTransport,
                })
              }
            >
              <SelectTrigger>
                <SelectValue>{transportLabel(props.draft.transport)}</SelectValue>
              </SelectTrigger>
              <SelectPopup>
                <SelectItem value="stdio">
                  {translate("settings.mcp.editor.transport.stdio")}
                </SelectItem>
                <SelectItem value="sse">
                  {translate("settings.mcp.editor.transport.sse")}
                </SelectItem>
                <SelectItem value="http">
                  {translate("settings.mcp.editor.transport.http")}
                </SelectItem>
              </SelectPopup>
            </Select>
          </div>

          {props.draft.transport === "stdio" ? (
            <>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="grid gap-2">
                  <Label>{translate("settings.mcp.editor.command")}</Label>
                  <Input
                    value={props.draft.command}
                    placeholder={translate("settings.mcp.editor.commandPlaceholder")}
                    onChange={(event) =>
                      props.onDraftChange({ ...props.draft, command: event.currentTarget.value })
                    }
                  />
                </div>
                <div className="grid gap-2">
                  <Label>{translate("settings.mcp.editor.cwd")}</Label>
                  <Input
                    value={props.draft.cwd}
                    placeholder={translate("settings.mcp.editor.cwdPlaceholder")}
                    onChange={(event) =>
                      props.onDraftChange({ ...props.draft, cwd: event.currentTarget.value })
                    }
                  />
                </div>
              </div>
              <div className="grid gap-2">
                <Label>{translate("settings.mcp.editor.arguments")}</Label>
                <Textarea
                  className="[&_textarea]:min-h-24"
                  variant="code"
                  size="sm"
                  value={props.draft.argsText}
                  placeholder={translate("settings.mcp.editor.argumentsPlaceholder")}
                  onChange={(event) =>
                    props.onDraftChange({ ...props.draft, argsText: event.currentTarget.value })
                  }
                />
              </div>
              <SecretEntriesEditor
                label={translate("settings.mcp.editor.environment")}
                entries={props.draft.env}
                namePlaceholder={MCP_ENV_EXAMPLE}
                onChange={(env) => props.onDraftChange({ ...props.draft, env })}
              />
            </>
          ) : (
            <>
              <div className="grid gap-2">
                <Label>{translate("settings.mcp.editor.url")}</Label>
                <Input
                  value={props.draft.url}
                  placeholder="https://example.com/mcp"
                  onChange={(event) =>
                    props.onDraftChange({ ...props.draft, url: event.currentTarget.value })
                  }
                />
              </div>
              <SecretEntriesEditor
                label={translate("settings.mcp.editor.headers")}
                entries={props.draft.headers}
                namePlaceholder={MCP_HEADER_EXAMPLE}
                onChange={(headers) => props.onDraftChange({ ...props.draft, headers })}
              />
            </>
          )}

          {props.error ? <p className="text-destructive text-xs">{props.error}</p> : null}
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" onClick={() => props.onOpenChange(false)}>
            {translate("settings.common.cancel")}
          </Button>
          <Button disabled={props.isSaving} onClick={props.onSave}>
            {translate("settings.mcp.editor.save")}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

function ImportSourceRows(props: {
  readonly sources: ReadonlyArray<AgentImportSource>;
  readonly selectedSourceIds: ReadonlyArray<string>;
  readonly isLoading: boolean;
  readonly onSelectedSourceIdsChange: (sourceIds: ReadonlyArray<string>) => void;
}) {
  const translate = useInterfaceTranslator().message;
  const selected = new Set(props.selectedSourceIds);

  if (props.isLoading) {
    return (
      <div className="rounded-md border p-4 text-muted-foreground text-sm">
        {translate("settings.mcp.import.scanning")}
      </div>
    );
  }

  if (props.sources.length === 0) {
    return (
      <div className="rounded-md border p-4 text-muted-foreground text-sm">
        {translate("settings.mcp.import.noneFound")}
      </div>
    );
  }

  return (
    <div className="max-h-72 overflow-y-auto rounded-md border">
      {props.sources.map((source) => {
        const disabled = source.mcpServerCount === 0;
        return (
          <label
            key={source.id}
            className={cn(
              "flex gap-3 border-b p-3 last:border-b-0",
              disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer",
            )}
          >
            <Checkbox
              checked={selected.has(source.id)}
              disabled={disabled}
              onCheckedChange={(checked) => {
                const next = new Set(selected);
                if (checked) next.add(source.id);
                else next.delete(source.id);
                props.onSelectedSourceIdsChange([...next]);
              }}
            />
            <span className="min-w-0 flex-1 space-y-1">
              <span className="flex min-w-0 items-center gap-2">
                <span className="truncate text-sm font-medium">{source.label}</span>
                <Badge variant="outline" size="sm">
                  {source.tool}
                </Badge>
              </span>
              <span className="block truncate text-muted-foreground text-xs">{source.path}</span>
              <span className="block text-muted-foreground text-xs">
                {translate("settings.mcp.serverCount", { count: source.mcpServerCount })},{" "}
                {translate("settings.mcp.import.skillCount", { count: source.skillCount })}
              </span>
            </span>
          </label>
        );
      })}
    </div>
  );
}

function McpImportDialog(props: {
  readonly open: boolean;
  readonly projects: ReadonlyArray<ProjectOption>;
  readonly sources: ReadonlyArray<AgentImportSource>;
  readonly selectedSourceIds: ReadonlyArray<string>;
  readonly isLoadingSources: boolean;
  readonly isImporting: boolean;
  readonly error: string | null;
  readonly scope: McpServerScope;
  readonly projectKey: string;
  readonly providers: ReturnType<typeof deriveMcpProviderTabs>;
  readonly providerRouting: McpProviderRouting;
  readonly replace: boolean;
  readonly deduplicate: boolean;
  readonly onSelectedSourceIdsChange: (sourceIds: ReadonlyArray<string>) => void;
  readonly onScopeChange: (scope: McpServerScope) => void;
  readonly onProjectKeyChange: (projectKey: string) => void;
  readonly onProviderRoutingChange: (routing: McpProviderRouting) => void;
  readonly onReplaceChange: (replace: boolean) => void;
  readonly onDeduplicateChange: (deduplicate: boolean) => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly onImport: () => void;
}) {
  const translate = useInterfaceTranslator().message;
  const project =
    props.projects.find((option) => option.key === props.projectKey) ?? props.projects[0] ?? null;
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogPopup className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{translate("settings.mcp.import.title")}</DialogTitle>
          <DialogDescription>{translate("settings.mcp.import.description")}</DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <ImportSourceRows
            sources={props.sources}
            selectedSourceIds={props.selectedSourceIds}
            isLoading={props.isLoadingSources}
            onSelectedSourceIdsChange={props.onSelectedSourceIdsChange}
          />
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="grid gap-2">
              <Label>{translate("settings.mcp.editor.scope")}</Label>
              <Select
                value={props.scope}
                onValueChange={(value) =>
                  props.onScopeChange((value ?? "global") as McpServerScope)
                }
              >
                <SelectTrigger>
                  <SelectValue>
                    {translate(
                      props.scope === "global"
                        ? "settings.mcp.editor.global"
                        : "settings.mcp.editor.project",
                    )}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  <SelectItem value="global">{translate("settings.mcp.editor.global")}</SelectItem>
                  <SelectItem value="project">
                    {translate("settings.mcp.editor.project")}
                  </SelectItem>
                </SelectPopup>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label>{translate("settings.mcp.editor.project")}</Label>
              <Select
                value={project?.key}
                disabled={props.scope !== "project" || props.projects.length === 0}
                onValueChange={(value) => props.onProjectKeyChange(value ?? "")}
              >
                <SelectTrigger>
                  <SelectValue>
                    {project?.name ?? translate("settings.mcp.editor.noProject")}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  {props.projects.map((option) => (
                    <SelectItem key={option.key} value={option.key}>
                      {option.name}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>
          </div>
          <div className="grid gap-2">
            <div className="flex items-center justify-between gap-3">
              <Label>{translate("settings.mcp.import.enableFor")}</Label>
              <label className="flex items-center gap-2 text-muted-foreground text-xs">
                <Checkbox
                  checked={props.providerRouting.mode === "all"}
                  onCheckedChange={(checked) =>
                    props.onProviderRoutingChange(
                      checked ? { mode: "all" } : { mode: "selected", instanceIds: [] },
                    )
                  }
                />
                {translate("settings.mcp.import.allAccounts")}
              </label>
            </div>
            {props.providerRouting.mode === "selected" ? (
              <div className="grid gap-2 rounded-lg border p-3 sm:grid-cols-2">
                {props.providers.map((provider) => (
                  <label key={provider.instanceId} className="flex items-center gap-2 text-xs">
                    <Checkbox
                      checked={
                        props.providerRouting.mode === "selected" &&
                        props.providerRouting.instanceIds.some((id) => id === provider.instanceId)
                      }
                      onCheckedChange={(checked) => {
                        if (props.providerRouting.mode !== "selected") return;
                        const ids = new Set(props.providerRouting.instanceIds);
                        if (checked) ids.add(provider.instanceId as ProviderInstanceId);
                        else ids.delete(provider.instanceId as ProviderInstanceId);
                        props.onProviderRoutingChange({ mode: "selected", instanceIds: [...ids] });
                      }}
                    />
                    <span className="truncate">{provider.label}</span>
                  </label>
                ))}
              </div>
            ) : null}
          </div>
          <label className="flex items-center gap-2 text-muted-foreground text-xs">
            <Switch
              checked={props.replace}
              onCheckedChange={(checked) => props.onReplaceChange(Boolean(checked))}
            />
            {translate("settings.mcp.import.replace")}
          </label>
          <label className="flex items-center gap-2 text-muted-foreground text-xs">
            <Switch
              checked={props.deduplicate}
              onCheckedChange={(checked) => props.onDeduplicateChange(Boolean(checked))}
            />
            {translate("settings.mcp.import.deduplicate")}
          </label>
          {props.error ? <p className="text-destructive text-xs">{props.error}</p> : null}
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" onClick={() => props.onOpenChange(false)}>
            {translate("settings.common.cancel")}
          </Button>
          <Button
            disabled={props.isImporting || props.selectedSourceIds.length === 0}
            onClick={props.onImport}
          >
            <UploadIcon className="size-4" />
            {translate("settings.mcp.import.action")}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

function CursorExportDialog(props: {
  readonly open: boolean;
  readonly projects: ReadonlyArray<ProjectOption>;
  readonly isExporting: boolean;
  readonly error: string | null;
  readonly json: string;
  readonly scope: ExportScope;
  readonly projectKey: string;
  readonly includeDisabled: boolean;
  readonly onScopeChange: (scope: ExportScope) => void;
  readonly onProjectKeyChange: (projectKey: string) => void;
  readonly onIncludeDisabledChange: (includeDisabled: boolean) => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly onRefresh: () => void;
  readonly onCopy: () => void;
}) {
  const translate = useInterfaceTranslator().message;
  const project =
    props.projects.find((option) => option.key === props.projectKey) ?? props.projects[0] ?? null;
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogPopup className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{translate("settings.mcp.export.title")}</DialogTitle>
          <DialogDescription>{translate("settings.mcp.export.description")}</DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <p className="rounded-md bg-muted/40 px-3 py-2 text-muted-foreground text-xs">
            {translate("settings.mcp.export.assignmentWarning")}
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="grid gap-2">
              <Label>{translate("settings.mcp.editor.scope")}</Label>
              <Select
                value={props.scope}
                onValueChange={(value) => props.onScopeChange((value ?? "all") as ExportScope)}
              >
                <SelectTrigger>
                  <SelectValue>
                    {props.scope === "all"
                      ? translate("settings.mcp.export.all")
                      : props.scope === "global"
                        ? translate("settings.mcp.editor.global")
                        : translate("settings.mcp.editor.project")}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  <SelectItem value="all">{translate("settings.mcp.export.all")}</SelectItem>
                  <SelectItem value="global">{translate("settings.mcp.editor.global")}</SelectItem>
                  <SelectItem value="project">
                    {translate("settings.mcp.editor.project")}
                  </SelectItem>
                </SelectPopup>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label>{translate("settings.mcp.editor.project")}</Label>
              <Select
                value={project?.key}
                disabled={props.scope !== "project" || props.projects.length === 0}
                onValueChange={(value) => props.onProjectKeyChange(value ?? "")}
              >
                <SelectTrigger>
                  <SelectValue>
                    {project?.name ?? translate("settings.mcp.editor.noProject")}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  {props.projects.map((option) => (
                    <SelectItem key={option.key} value={option.key}>
                      {option.name}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>
          </div>
          <label className="flex items-center gap-2 text-muted-foreground text-xs">
            <Switch
              checked={props.includeDisabled}
              onCheckedChange={(checked) => props.onIncludeDisabledChange(Boolean(checked))}
            />
            {translate("settings.mcp.export.includeDisabled")}
          </label>
          <Textarea
            readOnly
            className="[&_textarea]:min-h-64"
            variant="code"
            size="sm"
            value={props.json}
          />
          {props.error ? <p className="text-destructive text-xs">{props.error}</p> : null}
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" disabled={props.isExporting} onClick={props.onRefresh}>
            <RefreshCwIcon className="size-4" />
            {translate("settings.mcp.export.refresh")}
          </Button>
          <Button disabled={props.json.trim().length === 0} onClick={props.onCopy}>
            <CopyIcon className="size-4" />
            {translate("settings.mcp.export.copy")}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

export function McpServersSettingsPanel(props: {
  readonly search?: McpSettingsSearch;
  readonly embedded?: boolean;
  readonly showRuntimeSelector?: boolean;
  readonly onProviderChange?: (providerInstanceId: ProviderInstanceId) => void;
  readonly onBrowseStore?: () => void;
}) {
  const messages = useMessages();
  const translate = useInterfaceTranslator().message;
  const runRuntimeDetailsQuery = useAtomQueryRunner(
    agentSettingsEnvironment.mcp.runtimeServerDetailsQuery,
    { reportFailure: false },
  );
  const projects = useProjects();
  const serverConfigs = useServerConfigs();
  const providersByEnvironment = useEnvironmentProviders();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const projectEntries = projectOptions(projects);
  const [scopeFilter, setScopeFilter] = useState<ScopeFilter>("global");
  const [projectFilterKey, setProjectFilterKey] = useState(() => projectEntries[0]?.key ?? "");
  const selectedFilterProject =
    projectEntries.find((project) => project.key === projectFilterKey) ?? projectEntries[0] ?? null;
  const deepLinkedEnvironmentId =
    [...serverConfigs.keys()].find(
      (environmentId) => String(environmentId) === props.search?.environment,
    ) ?? null;
  const filterEnvironmentSelection = {
    primaryEnvironmentId:
      deepLinkedEnvironmentId === null && scopeFilter === "global" ? primaryEnvironmentId : null,
    selectedEnvironmentId:
      deepLinkedEnvironmentId ??
      (scopeFilter === "project" ? (selectedFilterProject?.environmentId ?? null) : null),
  };
  const filterEnvironmentId = resolveSettingsEnvironmentId(filterEnvironmentSelection);
  const filterEnvironment = useEnvironment(filterEnvironmentId);
  const authorizationAvailable = filterEnvironment?.entry.target._tag === "PrimaryConnectionTarget";
  const selectedServerConfig =
    filterEnvironmentId === null ? undefined : serverConfigs.get(filterEnvironmentId);
  const providers =
    filterEnvironmentId === null ? [] : (providersByEnvironment.get(filterEnvironmentId) ?? []);
  const providerStatusQuery = useEnvironmentQuery(
    filterEnvironmentId === null
      ? null
      : agentSettingsEnvironment.mcp.providerStatusQuery({
          environmentId: filterEnvironmentId,
          input: {
            includeNative: true,
            scope: scopeFilter,
            ...(scopeFilter === "project" && selectedFilterProject
              ? { projectCwd: selectedFilterProject.cwd }
              : {}),
          },
        }),
  );
  const providerCapabilities = new Map(
    (providerStatusQuery.data?.providers ?? []).map((status) => [
      String(status.instanceId),
      status.capability,
    ]),
  );
  const providerTabs = deriveMcpProviderTabs(
    providers.map((provider) => {
      const mcpCapability = providerCapabilities.get(String(provider.instanceId));
      return {
        ...provider,
        ...(mcpCapability ? { mcpCapability } : {}),
      };
    }),
    selectedServerConfig?.settings,
    messages,
  );
  const [selectedProviderId, setSelectedProviderId] = useState<string | null>(
    props.search?.provider ?? null,
  );
  const [appliedProviderDeepLink, setAppliedProviderDeepLink] = useState<string | null>(null);
  const selectedProvider =
    providerTabs.find((provider) => provider.instanceId === selectedProviderId) ??
    providerTabs[0] ??
    null;
  const selectedProviderInstanceId = selectedProvider?.instanceId as ProviderInstanceId | undefined;
  const servers = selectedServerConfig?.settings.mcp.servers ?? [];
  const existingIds = new Set(servers.map((server) => server.id));
  const [appliedServerDeepLink, setAppliedServerDeepLink] = useState<string | null>(null);

  const [editorOpen, setEditorOpen] = useState(false);
  const [editorMode, setEditorMode] = useState<EditorMode>("create");
  const [originalId, setOriginalId] = useState<string | null>(null);
  const [editorDraft, setEditorDraft] = useState<McpServerDraft>(() =>
    emptyDraft(projectEntries, props.search?.provider),
  );
  const [editorError, setEditorError] = useState<string | null>(null);

  const [importOpen, setImportOpen] = useState(false);
  const [importSourceSelection, setSelectedImportSourceIds] =
    useState<ReadonlyArray<string> | null>(null);
  const [importScope, setImportScope] = useState<McpServerScope>("global");
  const [importProviderRouting, setImportProviderRouting] = useState<McpProviderRouting>(() =>
    props.search?.provider
      ? { mode: "selected", instanceIds: [props.search.provider as ProviderInstanceId] }
      : { mode: "all" },
  );
  const [importProjectKey, setImportProjectKey] = useState(() => projectEntries[0]?.key ?? "");
  const [replaceOnImport, setReplaceOnImport] = useState(false);
  const [deduplicateOnImport, setDeduplicateOnImport] = useState(true);
  const [importError, setImportError] = useState<string | null>(null);

  const [exportOpen, setExportOpen] = useState(false);
  const [exportJson, setExportJson] = useState(EMPTY_CURSOR_JSON);
  const [exportScope, setExportScope] = useState<ExportScope>("all");
  const [exportProjectKey, setExportProjectKey] = useState(() => projectEntries[0]?.key ?? "");
  const [includeDisabledExport, setIncludeDisabledExport] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [isExporting, setIsExporting] = useState(false);

  const selectedImportProject =
    projectEntries.find((project) => project.key === importProjectKey) ?? projectEntries[0] ?? null;
  const importEnvironmentSelection = {
    primaryEnvironmentId:
      deepLinkedEnvironmentId === null && importScope === "global" ? primaryEnvironmentId : null,
    selectedEnvironmentId:
      deepLinkedEnvironmentId ??
      (importScope === "project" ? (selectedImportProject?.environmentId ?? null) : null),
  };
  const importEnvironmentId = resolveSettingsEnvironmentId(importEnvironmentSelection);

  const [selectedRuntimeContextId, setSelectedRuntimeContextId] = useState<string | null>(null);
  const runtimeState = useMcpManagementRuntime({
    enabled: true,
    environmentId: filterEnvironmentId,
    providerInstanceId: selectedProviderInstanceId,
    workspaceVersion: selectedServerConfig?.environment.capabilities.mcpWorkspaceVersion,
    selectedContextId: selectedRuntimeContextId,
    ...(props.search?.thread ? { preferredThreadId: props.search.thread } : {}),
    ...(props.search?.runtime ? { preferredRuntimeSessionId: props.search.runtime } : {}),
  });
  const runtimeApiSupported = runtimeState.supported;
  const runtimeContexts = runtimeState.contexts;
  const deepLinkedRuntimeContext = runtimeContexts.find(
    (context) =>
      String(context.threadId) === props.search?.thread &&
      String(context.runtimeSessionId) === props.search?.runtime,
  );
  const [appliedRuntimeDeepLink, setAppliedRuntimeDeepLink] = useState<string | null>(null);
  const selectedRuntimeContext = runtimeState.selectedContext;
  const [runtimeDetails, setRuntimeDetails] = useState<
    ReadonlyMap<string, McpRuntimeServerDetailsResult>
  >(() => new Map());
  const [loadingRuntimeDetails, setLoadingRuntimeDetails] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const currentRuntimeSelectorKeyRef = useRef<string | null>(null);
  const currentRuntimeSelectorKey =
    filterEnvironmentId && selectedProviderInstanceId && selectedRuntimeContext
      ? mcpRuntimeSelectorKey({
          environmentId: filterEnvironmentId,
          providerInstanceId: selectedProviderInstanceId,
          threadId: selectedRuntimeContext.threadId,
          runtimeSessionId: selectedRuntimeContext.runtimeSessionId,
        })
      : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes the committed runtime selector to asynchronous MCP detail requests so stale responses are discarded
  useLayoutEffect(() => {
    currentRuntimeSelectorKeyRef.current = currentRuntimeSelectorKey;
  }, [currentRuntimeSelectorKey, currentRuntimeSelectorKeyRef]);
  const readOnly = !useEnvironmentScope(filterEnvironmentId, AuthOrchestrationOperateScope);

  const importSourcesQuery = useEnvironmentQuery(
    importOpen && importEnvironmentId !== null
      ? agentSettingsEnvironment.mcp.importSourcesQuery({
          environmentId: importEnvironmentId,
          input: {},
        })
      : null,
  );

  const selectedImportSourceIds =
    importSourceSelection ??
    importSourcesQuery.data?.sources
      .filter((source) => source.mcpServerCount > 0)
      .map((source) => source.id) ??
    [];

  if (
    props.search?.provider &&
    props.search.provider !== appliedProviderDeepLink &&
    providerTabs.some((provider) => provider.instanceId === props.search?.provider)
  ) {
    setAppliedProviderDeepLink(props.search.provider);
    setSelectedProviderId(props.search.provider);
  }
  const deepLinkedServer = servers.find((server) => server.id === props.search?.server);
  if (deepLinkedServer && deepLinkedServer.id !== appliedServerDeepLink) {
    setAppliedServerDeepLink(deepLinkedServer.id);
    setScopeFilter(deepLinkedServer.scope);
    if (deepLinkedServer.scope === "project") {
      const project = projectEntries.find(
        (candidate) =>
          candidate.cwd === deepLinkedServer.projectCwd ||
          candidate.id === deepLinkedServer.projectId,
      );
      if (project) setProjectFilterKey(project.key);
    }
  }
  const runtimeDeepLink = `${props.search?.thread ?? ""}:${props.search?.runtime ?? ""}`;
  if (deepLinkedRuntimeContext && runtimeDeepLink !== appliedRuntimeDeepLink) {
    setAppliedRuntimeDeepLink(runtimeDeepLink);
    setSelectedRuntimeContextId(mcpRuntimeContextId(deepLinkedRuntimeContext));
    setRuntimeDetails(new Map());
    setLoadingRuntimeDetails(new Set());
  } else if (
    selectedRuntimeContext &&
    mcpRuntimeContextId(selectedRuntimeContext) !== selectedRuntimeContextId
  ) {
    setSelectedRuntimeContextId(mcpRuntimeContextId(selectedRuntimeContext));
  }

  const visibleServers = servers.filter((server) => {
    if (server.scope !== scopeFilter) return false;
    if (scopeFilter === "global") return true;
    if (!selectedFilterProject) return true;
    return (
      server.projectCwd === selectedFilterProject.cwd ||
      server.projectId === selectedFilterProject.id
    );
  });

  const createServer = useSettingsCommand(agentSettingsEnvironment.mcp.create);
  const updateServer = useSettingsCommand(agentSettingsEnvironment.mcp.update);
  const setProviderEnabled = useSettingsCommand(agentSettingsEnvironment.mcp.setProviderEnabled);
  const deleteServer = useSettingsCommand(agentSettingsEnvironment.mcp.delete);
  const importServers = useSettingsCommand(agentSettingsEnvironment.mcp.importSources);
  const exportServers = useSettingsCommand(agentSettingsEnvironment.mcp.exportCursorJson);
  const runRuntimeAction = useSettingsCommand(agentSettingsEnvironment.mcp.runtimeAction);

  const upsertMutation = useSettingsMutation({
    mutationFn: (input: {
      readonly environmentId: ProjectOption["environmentId"];
      readonly mode: EditorMode;
      readonly server: McpServerDefinition;
    }) => {
      return (input.mode === "create" ? createServer : updateServer)({
        environmentId: input.environmentId,
        input: { server: input.server },
      });
    },
    onSuccess: (result, input) => {
      setEditorOpen(false);
      setEditorError(null);
      toastManager.add(
        mcpMutationToastPresentation(
          result,
          input.mode === "create" ? "MCP server created" : "MCP server updated",
        ),
      );
    },
    onError: (error) => {
      setEditorError(errorMessage(error, "Failed to save MCP server."));
    },
  });

  const setProviderEnabledMutation = useSettingsMutation({
    mutationFn: (input: {
      readonly environmentId: ProjectOption["environmentId"];
      readonly serverId: McpServerId;
      readonly providerInstanceId: ProviderInstanceId;
      readonly enabled: boolean;
    }) =>
      setProviderEnabled({
        environmentId: input.environmentId,
        input: {
          serverId: input.serverId,
          providerInstanceId: input.providerInstanceId,
          enabled: input.enabled,
        },
      }),
    onSuccess: (result) => {
      toastManager.add(mcpMutationToastPresentation(result, "MCP assignment updated"));
    },
    onError: (error) => {
      toastManager.add({
        type: "error",
        title: translate("settings.mcp.toast.updateFailed"),
        description: errorMessage(error, "Failed to update MCP server."),
      });
    },
  });

  const deleteMutation = useSettingsMutation({
    mutationFn: async (input: {
      readonly environmentId: ProjectOption["environmentId"];
      readonly server: McpServerDefinition;
    }) => {
      const confirmed = await ensureLocalApi().dialogs.confirm(
        m(msg`Delete MCP server '${{ name: input.server.name }}'?`),
      );
      if (!confirmed) return null;
      return deleteServer({ environmentId: input.environmentId, input: { id: input.server.id } });
    },
    onSuccess: (result) => {
      if (result) toastManager.add(mcpMutationToastPresentation(result, "MCP server deleted"));
    },
    onError: (error) => {
      toastManager.add({
        type: "error",
        title: translate("settings.mcp.toast.deleteFailed"),
        description: errorMessage(error, "Failed to delete MCP server."),
      });
    },
  });

  const importMutation = useSettingsMutation({
    mutationFn: (input: {
      readonly environmentId: ProjectOption["environmentId"];
      readonly project: ProjectOption | null;
    }) =>
      importServers({
        environmentId: input.environmentId,
        input: {
          sourceIds: selectedImportSourceIds,
          providerRouting: importProviderRouting,
          scope: importScope,
          replace: replaceOnImport,
          deduplicate: deduplicateOnImport,
          ...(importScope === "project" && input.project
            ? { projectId: input.project.id, projectCwd: input.project.cwd }
            : {}),
        },
      }),
    onSuccess: (result) => {
      setImportOpen(false);
      setImportError(null);
      setSelectedImportSourceIds(null);
      toastManager.add(mcpMutationToastPresentation(result, "MCP servers imported"));
    },
    onError: (error) => {
      setImportError(errorMessage(error, "Failed to import MCP servers."));
    },
  });

  const openCreateDialog = () => {
    setEditorMode("create");
    setOriginalId(null);
    setEditorDraft({
      ...emptyDraft(projectEntries, selectedProviderInstanceId),
      scope: scopeFilter,
      projectKey: selectedFilterProject?.key ?? projectEntries[0]?.key ?? "",
    });
    setEditorError(null);
    setEditorOpen(true);
  };

  const openEditDialog = (server: McpServerDefinition) => {
    setEditorMode("edit");
    setOriginalId(server.id);
    setEditorDraft(draftFromServer(server, projectEntries));
    setEditorError(null);
    setEditorOpen(true);
  };

  const openDuplicateDialog = (server: McpServerDefinition) => {
    setEditorMode("create");
    setOriginalId(null);
    setEditorDraft(duplicateDraftFromServer(server, projectEntries, existingIds));
    setEditorError(null);
    setEditorOpen(true);
  };

  const saveEditorDraft = () => {
    const validationError = validateDraft({
      draft: editorDraft,
      mode: editorMode,
      originalId,
      existingIds,
      projects: projectEntries,
    });
    if (validationError) {
      setEditorError(validationError);
      return;
    }
    const project = selectedProject(editorDraft, projectEntries);
    let environmentId: ProjectOption["environmentId"];
    try {
      environmentId = requireSettingsEnvironment({
        primaryEnvironmentId:
          deepLinkedEnvironmentId === null && editorDraft.scope === "global"
            ? primaryEnvironmentId
            : null,
        selectedEnvironmentId:
          deepLinkedEnvironmentId ??
          (editorDraft.scope === "project" ? (project?.environmentId ?? null) : null),
      }).environmentId;
    } catch (error) {
      setEditorError(errorMessage(error, "No environment is available."));
      return;
    }
    setEditorError(null);
    upsertMutation.mutate({
      environmentId,
      mode: editorMode,
      server: draftToServer(editorDraft, projectEntries),
    });
  };

  const openImportDialog = () => {
    setSelectedImportSourceIds(null);
    setImportScope(scopeFilter);
    setImportProjectKey(selectedFilterProject?.key ?? projectEntries[0]?.key ?? "");
    setImportError(null);
    setReplaceOnImport(false);
    setDeduplicateOnImport(true);
    setImportProviderRouting(
      selectedProviderInstanceId
        ? { mode: "selected", instanceIds: [selectedProviderInstanceId] }
        : { mode: "all" },
    );
    setImportOpen(true);
  };

  const startImport = () => {
    if (
      importProviderRouting.mode === "selected" &&
      importProviderRouting.instanceIds.length === 0
    ) {
      setImportError(m(msg("Select at least one provider account for imported MCP servers.")));
      return;
    }
    if (importScope === "project" && !selectedImportProject) {
      setImportError(m(msg("Select a project before importing.")));
      return;
    }
    if (importEnvironmentId === null) {
      setImportError(m(msg("No environment is available for this import.")));
      return;
    }
    importMutation.mutate({
      environmentId: importEnvironmentId,
      project: selectedImportProject,
    });
  };

  const buildExportInput = (input: {
    readonly scope: ExportScope;
    readonly project: ProjectOption | null;
    readonly includeDisabled: boolean;
  }) => {
    return {
      includeDisabled: input.includeDisabled,
      ...(input.scope !== "all" ? { scope: input.scope } : {}),
      ...(input.scope === "project" && input.project
        ? { projectId: input.project.id, projectCwd: input.project.cwd }
        : {}),
    };
  };

  const refreshExportJson = async (
    input: {
      readonly scope: ExportScope;
      readonly projectKey: string;
      readonly includeDisabled: boolean;
    } = {
      scope: exportScope,
      projectKey: exportProjectKey,
      includeDisabled: includeDisabledExport,
    },
  ) => {
    setIsExporting(true);
    setExportError(null);
    await Promise.resolve()
      .then(() => {
        const project =
          projectEntries.find((option) => option.key === input.projectKey) ??
          projectEntries[0] ??
          null;
        if (input.scope === "project" && !project) {
          throw new Error("Select a project before exporting.");
        }
        const target = requireSettingsEnvironment({
          primaryEnvironmentId:
            deepLinkedEnvironmentId === null && input.scope !== "project"
              ? primaryEnvironmentId
              : null,
          selectedEnvironmentId:
            deepLinkedEnvironmentId ??
            (input.scope === "project" ? (project?.environmentId ?? null) : null),
        });
        return exportServers({
          environmentId: target.environmentId,
          input: {
            ...buildExportInput({
              scope: input.scope,
              project,
              includeDisabled: input.includeDisabled,
            }),
            ...(selectedProviderInstanceId
              ? { providerInstanceId: selectedProviderInstanceId }
              : {}),
          },
        });
      })
      .then((result) => setExportJson(result.json))
      .catch((error: unknown) =>
        setExportError(errorMessage(error, "Failed to export MCP servers.")),
      )
      .finally(() => setIsExporting(false));
  };

  const openExportDialog = () => {
    const projectKey = selectedFilterProject?.key ?? projectEntries[0]?.key ?? "";
    setExportScope(scopeFilter);
    setExportProjectKey(projectKey);
    setIncludeDisabledExport(false);
    setExportJson(EMPTY_CURSOR_JSON);
    setExportError(null);
    setExportOpen(true);
    void refreshExportJson({
      scope: scopeFilter,
      projectKey,
      includeDisabled: false,
    });
  };

  const copyExportJson = () => {
    if (!navigator.clipboard?.writeText) {
      setExportError(m(msg("Clipboard copy is unavailable in this browser.")));
      return;
    }
    void navigator.clipboard
      .writeText(exportJson)
      .then(() => {
        toastManager.add({ type: "success", title: translate("settings.mcp.toast.copied") });
      })
      .catch((error: unknown) => {
        setExportError(errorMessage(error, "Failed to copy MCP JSON."));
      });
  };

  const runtimeActionMutation = useSettingsMutation({
    mutationFn: (input: {
      readonly action: McpRuntimeAction;
      readonly selectorKey: string;
      readonly target: McpRuntimeDetailsTarget;
    }) =>
      runRuntimeAction({
        environmentId: input.target.environmentId,
        input: {
          providerInstanceId: input.target.providerInstanceId,
          threadId: input.target.threadId,
          runtimeSessionId: input.target.runtimeSessionId,
          providerKey: input.target.providerKey,
          action: input.action,
        },
      }),
    onSuccess: (result, input) => {
      if (currentRuntimeSelectorKeyRef.current !== input.selectorKey) return;
      if (result.authorizationUrl) {
        void ensureLocalApi()
          .shell.openExternal(result.authorizationUrl)
          .catch((error: unknown) => {
            toastManager.add({
              type: "error",
              title: translate("settings.mcp.toast.authorizationFailed"),
              description: errorMessage(error, "Open the authorization URL on the host."),
            });
          });
      }
      if (result.message) {
        toastManager.add({ type: result.accepted ? "success" : "info", title: result.message });
      }
    },
    onError: (error, input) => {
      if (currentRuntimeSelectorKeyRef.current !== input.selectorKey) return;
      toastManager.add({
        type: "error",
        title: translate("settings.mcp.toast.actionFailed"),
        description: errorMessage(error, "The provider could not perform this action."),
      });
    },
  });

  const loadRuntimeServerDetails = async (serverKey: string) => {
    if (!filterEnvironmentId || !selectedRuntimeContext || !selectedProviderInstanceId) return;
    const target = {
      environmentId: filterEnvironmentId,
      providerInstanceId: selectedProviderInstanceId,
      threadId: selectedRuntimeContext.threadId,
      runtimeSessionId: selectedRuntimeContext.runtimeSessionId,
      providerKey: serverKey as McpRuntimeServerKey,
    };
    const selectorKey = mcpRuntimeSelectorKey(target);
    const detailsKey = mcpRuntimeServerDetailsKey(target);
    if (loadingRuntimeDetails.has(detailsKey)) return;
    setLoadingRuntimeDetails((current) => new Set(current).add(detailsKey));
    await Promise.resolve()
      .then(() =>
        runRuntimeDetailsQuery({
          environmentId: target.environmentId,
          input: {
            providerInstanceId: target.providerInstanceId,
            threadId: target.threadId,
            runtimeSessionId: target.runtimeSessionId,
            providerKey: target.providerKey,
          },
        }),
      )
      .then((result) => {
        if (result._tag === "Failure") throw Cause.squash(result.cause);
        if (currentRuntimeSelectorKeyRef.current !== selectorKey) return;
        setRuntimeDetails((current) => new Map(current).set(detailsKey, result.value));
      })
      .catch((error: unknown) => {
        if (currentRuntimeSelectorKeyRef.current !== selectorKey) return;
        toastManager.add({
          type: "error",
          title: translate("settings.mcp.toast.inventoryFailed"),
          description: errorMessage(error, "The provider did not return server details."),
        });
      })
      .finally(() => {
        setLoadingRuntimeDetails((current) => {
          const next = new Set(current);
          next.delete(detailsKey);
          return next;
        });
      });
  };

  const configuredServerViews: ReadonlyArray<McpConfiguredServerView> = visibleServers.map(
    (server) => ({
      id: String(server.id),
      name: server.name,
      enabledForProvider:
        selectedProviderInstanceId && selectedProvider?.supportsUserMcp
          ? isMcpServerEnabledForProvider(server, selectedProviderInstanceId)
          : false,
      globallyEnabled: server.enabled,
      globalScope: server.scope === "global",
      scopeLabel: scopeLabel(server, messages),
      transport: transportLabel(server.transport),
      summary: serverSummary(server),
      secretCount: serverSecretCount(server),
    }),
  );
  const runtimeServerViews =
    runtimeState.snapshot?.servers.map((server) => {
      const detailsKey =
        filterEnvironmentId && selectedProviderInstanceId && selectedRuntimeContext
          ? mcpRuntimeServerDetailsKey({
              environmentId: filterEnvironmentId,
              providerInstanceId: selectedProviderInstanceId,
              threadId: selectedRuntimeContext.threadId,
              runtimeSessionId: selectedRuntimeContext.runtimeSessionId,
              providerKey: server.providerKey,
            })
          : null;
      return toMcpRuntimeServerView(
        server,
        detailsKey ? runtimeDetails.get(detailsKey) : undefined,
        detailsKey ? loadingRuntimeDetails.has(detailsKey) : false,
        authorizationAvailable,
        messages,
      );
    }) ?? [];
  const managementSummary = deriveMcpManagementSummary(
    {
      applicableConfiguredCount: configuredServerViews.filter(
        (server) => server.globallyEnabled && server.enabledForProvider,
      ).length,
      runtimeSupported: runtimeApiSupported,
      snapshot: runtimeState.snapshot,
    },
    messages,
  );
  const selectedContextView = selectedRuntimeContext
    ? toMcpRuntimeContextView(selectedRuntimeContext)
    : undefined;
  const runtimeContextViews = runtimeContexts.map(toMcpRuntimeContextView);
  const displayedRuntimeContexts =
    selectedRuntimeContextId &&
    !runtimeContextViews.some((context) => context.id === selectedRuntimeContextId)
      ? [
          ...runtimeContextViews,
          {
            id: selectedRuntimeContextId,
            runtimeSessionId: selectedRuntimeContextId,
            threadId: selectedRuntimeContextId,
            label: translate("settings.mcp.session.ended"),
            live: false,
          },
        ]
      : runtimeContextViews;

  return (
    <SettingsPageContainer
      className={cn("max-w-5xl", props.embedded && "max-w-none gap-3 p-0 sm:p-0")}
      {...(props.embedded ? { viewportClassName: "overflow-visible p-0 sm:p-0" } : {})}
    >
      <SettingsSection
        className={props.embedded ? "mcp-workspace-settings" : undefined}
        variant={props.embedded ? "plain" : "grouped"}
        title={translate("settings.mcp.store.installedServers")}
        headerAction={
          <div className="flex items-center gap-1.5">
            <Button size="xs" variant="outline" disabled={readOnly} onClick={openImportDialog}>
              <UploadIcon className="size-3.5" />
              {translate("settings.mcp.page.import")}
            </Button>
            <Button size="xs" variant="outline" onClick={openExportDialog}>
              <FileJsonIcon className="size-3.5" />
              {translate("settings.mcp.page.export")}
            </Button>
            {filterEnvironmentId ? (
              <ExtensionStoreButton
                environmentId={filterEnvironmentId}
                providerInstanceId={selectedProviderInstanceId}
                projectCwd={selectedFilterProject?.cwd}
                {...(props.onBrowseStore ? { onBrowse: props.onBrowseStore } : {})}
              />
            ) : null}
            <Button size="xs" disabled={readOnly} onClick={openCreateDialog}>
              <PlusIcon className="size-3.5" />
              {translate("settings.mcp.page.new")}
            </Button>
          </div>
        }
      >
        <div className="mb-3 px-1">
          <McpScopeFilterControls
            scope={scopeFilter}
            projectKey={selectedFilterProject?.key ?? ""}
            projects={projectEntries}
            onScopeChange={setScopeFilter}
            onProjectKeyChange={setProjectFilterKey}
          />
        </div>
        <McpProviderWorkspace
          providers={providerTabs}
          selectedProviderId={selectedProvider?.instanceId ?? null}
          contexts={displayedRuntimeContexts}
          selectedContextId={selectedContextView?.id ?? selectedRuntimeContextId}
          configuredServers={configuredServerViews}
          runtimeServers={mergeNativeMcpServers(
            runtimeServerViews,
            providerStatusQuery.data?.providers.find(
              (provider) => provider.instanceId === selectedProviderInstanceId,
            )?.nativeServers ?? [],
          )}
          runtimeSummary={managementSummary}
          runtimeSupported={runtimeApiSupported}
          embedded={props.embedded === true}
          {...(runtimeState.contextError || runtimeState.runtimeError || providerStatusQuery.error
            ? {
                runtimeError:
                  runtimeState.contextError ??
                  runtimeState.runtimeError ??
                  providerStatusQuery.error ??
                  "MCP runtime status could not be loaded.",
              }
            : {})}
          providerAssignmentsSupported={selectedProvider?.supportsUserMcp ?? false}
          showProviderTabs={!props.embedded}
          showRuntimeSelector={props.showRuntimeSelector ?? !props.embedded}
          readOnly={readOnly}
          isLoadingRuntime={
            runtimeState.isLoading ||
            (providerStatusQuery.data === null && providerStatusQuery.isPending)
          }
          {...(props.search?.server ? { focusedServerKey: props.search.server } : {})}
          pendingProviderServerIds={
            setProviderEnabledMutation.isPending
              ? new Set([String(setProviderEnabledMutation.variables.serverId)])
              : new Set()
          }
          pendingRuntimeAction={
            runtimeActionMutation.isPending
              ? {
                  serverKey: String(runtimeActionMutation.variables.target.providerKey),
                  action: runtimeActionMutation.variables.action,
                }
              : null
          }
          onSelectProvider={(providerId) => {
            setSelectedProviderId(providerId);
            setSelectedRuntimeContextId(null);
            setRuntimeDetails(new Map());
            setLoadingRuntimeDetails(new Set());
            props.onProviderChange?.(providerId as ProviderInstanceId);
          }}
          onSelectContext={(contextId) => {
            setSelectedRuntimeContextId(contextId);
            setRuntimeDetails(new Map());
            setLoadingRuntimeDetails(new Set());
          }}
          onToggleProviderServer={(serverId, enabled) => {
            if (filterEnvironmentId === null || !selectedProviderInstanceId) return;
            setProviderEnabledMutation.mutate({
              environmentId: filterEnvironmentId,
              serverId: serverId as McpServerId,
              providerInstanceId: selectedProviderInstanceId,
              enabled,
            });
          }}
          onEditServer={(serverId) => {
            const server = visibleServers.find((candidate) => candidate.id === serverId);
            if (server) openEditDialog(server);
          }}
          onDuplicateServer={(serverId) => {
            const server = visibleServers.find((candidate) => candidate.id === serverId);
            if (server) openDuplicateDialog(server);
          }}
          onDeleteServer={(serverId) => {
            const server = visibleServers.find((candidate) => candidate.id === serverId);
            if (!server || filterEnvironmentId === null) return;
            deleteMutation.mutate({ environmentId: filterEnvironmentId, server });
          }}
          onRuntimeAction={(serverKey, action) => {
            if (!filterEnvironmentId || !selectedRuntimeContext || !selectedProviderInstanceId) {
              return;
            }
            const target = {
              environmentId: filterEnvironmentId,
              providerInstanceId: selectedProviderInstanceId,
              threadId: selectedRuntimeContext.threadId,
              runtimeSessionId: selectedRuntimeContext.runtimeSessionId,
              providerKey: serverKey as McpRuntimeServerKey,
            };
            runtimeActionMutation.mutate({
              action,
              selectorKey: mcpRuntimeSelectorKey(target),
              target,
            });
          }}
          onLoadServerDetails={(serverKey) => void loadRuntimeServerDetails(serverKey)}
        />
      </SettingsSection>

      <McpServerEditorDialog
        open={editorOpen}
        mode={editorMode}
        draft={editorDraft}
        projects={projectEntries}
        providers={mcpInstallationTargets(providerTabs)}
        isSaving={upsertMutation.isPending}
        error={editorError}
        onDraftChange={setEditorDraft}
        onOpenChange={setEditorOpen}
        onSave={saveEditorDraft}
      />
      <McpImportDialog
        open={importOpen}
        projects={projectEntries}
        sources={importSourcesQuery.data?.sources ?? []}
        selectedSourceIds={selectedImportSourceIds}
        isLoadingSources={importSourcesQuery.isPending}
        isImporting={importMutation.isPending}
        error={importError}
        scope={importScope}
        projectKey={importProjectKey}
        providers={mcpInstallationTargets(providerTabs)}
        providerRouting={importProviderRouting}
        replace={replaceOnImport}
        deduplicate={deduplicateOnImport}
        onSelectedSourceIdsChange={setSelectedImportSourceIds}
        onScopeChange={setImportScope}
        onProjectKeyChange={setImportProjectKey}
        onProviderRoutingChange={setImportProviderRouting}
        onReplaceChange={setReplaceOnImport}
        onDeduplicateChange={setDeduplicateOnImport}
        onOpenChange={setImportOpen}
        onImport={startImport}
      />
      <CursorExportDialog
        open={exportOpen}
        projects={projectEntries}
        isExporting={isExporting}
        error={exportError}
        json={exportJson}
        scope={exportScope}
        projectKey={exportProjectKey}
        includeDisabled={includeDisabledExport}
        onScopeChange={setExportScope}
        onProjectKeyChange={setExportProjectKey}
        onIncludeDisabledChange={setIncludeDisabledExport}
        onOpenChange={setExportOpen}
        onRefresh={() => void refreshExportJson()}
        onCopy={copyExportJson}
      />
    </SettingsPageContainer>
  );
}
