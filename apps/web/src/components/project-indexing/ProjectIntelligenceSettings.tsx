import type { ProjectIndexClientApi } from "@t3tools/client-runtime/project-indexing";
import {
  resolveProjectIndexSettings,
  type EnvironmentId,
  type ProjectIndexModelSelection,
  type ProjectIndexScopeInput,
  type ProjectIndexSettingsPatch,
  type ProjectIndexStatusV1,
  type ServerProvider,
} from "@t3tools/contracts";
import { isFetchCapableProvider } from "@t3tools/shared/fetchMode";
import { supportsModelSelectionPurpose } from "@t3tools/shared/model";
import { useGT } from "gt-react";
import { useState } from "react";
import { useInterfaceTranslator } from "../../hooks/useInterfaceTranslator";
import { formatBytes } from "../../lib/formatBytes";
import { SettingsRow, SettingsSection } from "../settings/settingsLayout";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { NativeSelect } from "../ui/select";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import { useProjectIndexQuery } from "./ProjectIndexEntityBrowser";
import { projectIndexModelLabel } from "./projectIndexModelLabel";

interface Props {
  readonly api: ProjectIndexClientApi;
  readonly scope: ProjectIndexScopeInput;
  readonly environmentId: EnvironmentId;
  readonly providers: readonly ServerProvider[];
  readonly status: ProjectIndexStatusV1;
  readonly disabled: boolean;
  readonly onChange: (patch: ProjectIndexSettingsPatch) => void;
}

function modelKey(selection: ProjectIndexModelSelection | null | undefined) {
  return selection ? JSON.stringify([selection.instanceId, selection.model]) : "";
}

function ModelSetting({
  title,
  providers,
  selection,
  embedding,
  disabled,
  fallback,
  onChange,
}: {
  title: string;
  providers: readonly ServerProvider[];
  selection: ProjectIndexModelSelection | null | undefined;
  embedding: boolean;
  disabled: boolean;
  fallback: string;
  onChange: (selection: ProjectIndexModelSelection | null) => void;
}) {
  const options = providers.flatMap((provider) => {
    if (!provider.enabled || !provider.installed || provider.availability === "unavailable")
      return [];
    if (
      embedding
        ? provider.driver !== "lmstudio" && provider.driver !== "openaiCompatible"
        : !isFetchCapableProvider(provider) || provider.status !== "ready"
    )
      return [];
    return provider.models
      .filter((model) =>
        embedding
          ? model.isVerified !== false && /embed|bge-|e5-|nomic-embed/i.test(model.slug)
          : model.isSelectable !== false &&
            model.supportsTextGeneration !== false &&
            !!model.capabilities?.contextWindow &&
            supportsModelSelectionPurpose(model, "text-generation"),
      )
      .map((model) => ({ instanceId: provider.instanceId, model: model.slug }));
  });
  const selected = modelKey(selection);
  return (
    <SettingsRow
      title={title}
      control={
        <NativeSelect
          className="w-full sm:w-64"
          size="sm"
          disabled={disabled}
          aria-label={title}
          value={selected}
          onChange={(event) =>
            onChange(options.find((option) => modelKey(option) === event.target.value) ?? null)
          }
        >
          <option value="">{fallback}</option>
          {selected && !options.some((option) => modelKey(option) === selected) && (
            <option disabled value={selected}>
              {projectIndexModelLabel(selection ?? null, providers)}
            </option>
          )}
          {options.map((option) => (
            <option key={modelKey(option)} value={modelKey(option)}>
              {projectIndexModelLabel(option, providers)}
            </option>
          ))}
        </NativeSelect>
      }
    />
  );
}

function Limits({ status, disabled, onChange }: Props) {
  const gt = useGT();
  const { settings } = status;
  const [numbers, setNumbers] = useState({
    monthlyTokens: String(settings.monthlyTokens ?? 0),
    monthlyUsd: String(settings.monthlyUsd ?? 0),
    maxWorkers: String(settings.maxWorkers ?? 2),
    contextTokens: String(settings.contextTokens ?? 2000),
  });
  const [paths, setPaths] = useState((settings.excludedPaths ?? []).join("\n"));
  const [types, setTypes] = useState((settings.excludedFileTypes ?? []).join("\n"));
  const fields = [
    ["maxWorkers", gt`Workers`, 1, 16],
    ["contextTokens", gt`Context tokens`, 1, 24000],
    ["monthlyTokens", gt`Monthly tokens`, 0, Number.MAX_SAFE_INTEGER],
    ["monthlyUsd", gt`Monthly budget (USD)`, 0, 1000000000],
  ] as const;
  const lines = (value: string) => [
    ...new Set(
      value
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean),
    ),
  ];
  const excludedPaths = lines(paths),
    excludedFileTypes = lines(types);
  const invalid = [excludedPaths, excludedFileTypes].some(
    (list) => list.length > 128 || list.some((value) => value.length > 1024),
  );
  return (
    <form
      className="space-y-3 px-3 py-3 sm:px-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (disabled || invalid) return;
        const monthlyTokens = Number(numbers.monthlyTokens);
        onChange({
          monthlyTokens,
          monthlyUsd: Number(numbers.monthlyUsd),
          maxWorkers: Number(numbers.maxWorkers),
          contextTokens: Number(numbers.contextTokens),
          excludedPaths,
          excludedFileTypes,
          ...(monthlyTokens === 0 && settings.enhanced ? { enhanced: false } : {}),
        });
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        {fields.map(([id, label, min, max]) => (
          <label key={id} className="grid min-w-0 gap-1 text-xs">
            {label}
            <Input
              size="sm"
              type="number"
              disabled={disabled}
              min={min}
              max={max}
              step={id === "monthlyUsd" ? "any" : 1}
              required
              value={numbers[id]}
              onChange={(event) => setNumbers({ ...numbers, [id]: event.target.value })}
            />
          </label>
        ))}
        <label className="grid min-w-0 gap-1 text-xs">
          {gt`Excluded paths`}
          <Textarea
            size="sm"
            rows={2}
            variant="code"
            disabled={disabled}
            value={paths}
            placeholder={gt`Enter one per line.`}
            onChange={(event) => setPaths(event.target.value)}
          />
        </label>
        <label className="grid min-w-0 gap-1 text-xs">
          {gt`Excluded file types`}
          <Textarea
            size="sm"
            rows={2}
            variant="code"
            disabled={disabled}
            value={types}
            placeholder={gt`Enter one per line.`}
            onChange={(event) => setTypes(event.target.value)}
          />
        </label>
      </div>
      {invalid && (
        <p
          role="alert"
          className="text-xs text-destructive-foreground"
        >{gt`Use up to 128 entries per list and 1,024 characters per entry.`}</p>
      )}
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">{gt`A monthly USD limit is required for metered models.`}</p>
        <Button size="sm" type="submit" disabled={disabled || invalid}>{gt`Save`}</Button>
      </div>
    </form>
  );
}

function Diagnostics({ api, environmentId, scope, status }: Props) {
  const { message, number, date } = useInterfaceTranslator();
  const gt = useGT();
  const [refresh, increment] = useState(0);
  const [open, setOpen] = useState(false);
  const query = useProjectIndexQuery({
    api,
    scope,
    environmentId,
    request: { operation: "overview", includeGraph: true, maxTokens: 6000 },
    revision: status.revision,
    workspaceFingerprint: status.scope.workspaceFingerprint,
    refreshToken: JSON.stringify([refresh, status.settings]),
    enabled: open,
  });
  const graph = query?.result?.intelligence;
  const diagnostics = graph?.diagnostics;
  const usd = (amount: number) =>
    number(amount, { style: "currency", currency: "USD", maximumFractionDigits: 6 });
  return (
    <details
      className="mx-3 my-3 space-y-3 rounded-lg border p-3 text-xs sm:mx-4"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="cursor-pointer font-medium">
        {gt`Source preview`} · {gt`Usage history`}
      </summary>
      <div className="flex items-center justify-between gap-2">
        <span className="text-muted-foreground">
          {message("projectIndexing.updatedAt", {
            time: date(new Date(status.updatedAt), { timeStyle: "short" }),
          })}
        </span>
        <Button
          size="xs"
          variant="outline"
          onClick={() => increment(refresh + 1)}
        >{gt`Refresh`}</Button>
      </div>
      {graph ? (
        <div className="space-y-1 text-muted-foreground">
          <p>
            {message("projectIndexing.indexSummary", {
              files: number(status.coverage.indexedFiles),
              entities: number(status.coverage.totalEntities),
            })}
          </p>
          <p className="wrap-anywhere">
            {message("projectIndexing.firstPage")} · {gt`Language`}{" "}
            {Array.from(
              new Set(graph.nodes.flatMap((node) => (node.language ? [node.language] : []))),
            )
              .sort()
              .join(", ") || "–"}{" "}
            · {gt`Stale`} {number(graph.nodes.filter((node) => node.freshness === "stale").length)}
          </p>
        </div>
      ) : null}
      {query?.error || query?.scopeChanged ? (
        <p role="alert">{query?.error ?? message("projectIndexing.scopeChanged")}</p>
      ) : !query ? (
        <p role="status">{message("projectIndexing.loading")}</p>
      ) : diagnostics ? (
        <>
          {diagnostics.pausedReason && (
            <p role="status" className="text-warning-foreground">
              {diagnostics.pausedReason}
            </p>
          )}
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {[
              [gt`Storage`, formatBytes(diagnostics.storageBytes)],
              [gt`Queued`, number(diagnostics.queued)],
              [gt`Monthly tokens`, number(diagnostics.usedTokens)],
              [gt`Cost`, usd(diagnostics.usedUsd)],
              [
                message("projectIndexing.entities"),
                diagnostics.nodeCount == null ? "–" : number(diagnostics.nodeCount),
              ],
              [
                message("knowledgeGraph.relationships"),
                diagnostics.edgeCount == null ? "–" : number(diagnostics.edgeCount),
              ],
            ].map(([label, value]) => (
              <div key={label}>
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="font-medium tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
          {diagnostics.history.length > 0 && (
            <table className="w-full text-start tabular-nums">
              <thead>
                <tr className="text-muted-foreground">
                  <th className="text-start">{gt`Usage history`}</th>
                  <th className="text-end">{gt`Tokens`}</th>
                  <th className="text-end">USD</th>
                </tr>
              </thead>
              <tbody>
                {diagnostics.history.map((row) => (
                  <tr key={row.month}>
                    <td>{row.month}</td>
                    <td className="text-end">{number(row.tokens)}</td>
                    <td className="text-end">{usd(row.usd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <h4 className="font-medium">{gt`Source preview`}</h4>
          <pre className="max-h-52 overflow-auto rounded-lg bg-muted/50 p-2 whitespace-pre-wrap wrap-anywhere select-text">
            {diagnostics.preview || message("knowledgeGraph.sourceUnavailable")}
          </pre>
        </>
      ) : (
        <p>{message("knowledgeGraph.sourceUnavailable")}</p>
      )}
    </details>
  );
}

export function ProjectIntelligenceSettings(props: Props) {
  const { message } = useInterfaceTranslator();
  const gt = useGT();
  const { status, providers, disabled } = props;
  const settings = status.settings;
  const enabled = resolveProjectIndexSettings(settings, status.defaults).enabled;
  const update = (patch: ProjectIndexSettingsPatch) => {
    if (!disabled) props.onChange(patch);
  };
  const automatic = settings.autoContext !== false;
  const toggle = (
    id:
      | "lightweightEnabled"
      | "autoRefresh"
      | "autoContext"
      | "includeHistory"
      | "includeTests"
      | "includeConventions"
      | "compactionReferences",
    title: string,
  ) => (
    <SettingsRow
      title={title}
      control={
        <Switch
          disabled={disabled}
          checked={settings[id] ?? true}
          aria-label={title}
          onCheckedChange={(value) => update({ [id]: value })}
        />
      }
    />
  );
  return (
    <>
      <SettingsSection title={message("projectIndexing.options")}>
        {toggle("lightweightEnabled", gt`Lightweight graph`)}
        {toggle("autoRefresh", gt`Automatic refresh`)}
        <SettingsRow
          title={gt`Background priority`}
          control={
            <NativeSelect
              size="sm"
              aria-label={gt`Background priority`}
              value={settings.priority ?? "normal"}
              disabled={disabled}
              onChange={(event) =>
                update({
                  priority:
                    event.target.value === "high"
                      ? "high"
                      : event.target.value === "low"
                        ? "low"
                        : "normal",
                })
              }
            >
              <option value="low">{gt`Low`}</option>
              <option value="normal">{gt`Normal`}</option>
              <option value="high">{gt`High`}</option>
            </NativeSelect>
          }
        />
        <Limits
          {...props}
          key={JSON.stringify([
            settings.monthlyTokens,
            settings.monthlyUsd,
            settings.maxWorkers,
            settings.contextTokens,
            settings.excludedPaths,
            settings.excludedFileTypes,
          ])}
        />
      </SettingsSection>
      <SettingsSection title={gt`Enhanced indexing`}>
        {(["summaryModel", "embeddingModel", "rerankingModel"] as const).map((key) => (
          <ModelSetting
            key={key}
            providers={providers}
            selection={settings[key]}
            disabled={disabled}
            embedding={key === "embeddingModel"}
            title={
              key === "summaryModel"
                ? gt`Summary model`
                : key === "embeddingModel"
                  ? gt`Embedding model`
                  : gt`Reranking model`
            }
            fallback={
              key === "summaryModel"
                ? gt`Automatic`
                : key === "embeddingModel"
                  ? gt`Local`
                  : gt`Off`
            }
            onChange={(selection) => update({ [key]: selection })}
          />
        ))}
        <Diagnostics {...props} />
        <SettingsRow
          title={gt`Enhanced indexing`}
          description={gt`Enhanced indexing sends selected source excerpts to the configured providers.`}
          status={
            !(settings.monthlyTokens ?? 0)
              ? gt`Set a monthly token limit before enabling enhanced indexing.`
              : null
          }
          control={
            <Switch
              aria-label={gt`Enhanced indexing`}
              checked={settings.enhanced === true}
              disabled={
                disabled || (!settings.enhanced && (!enabled || !(settings.monthlyTokens ?? 0)))
              }
              onCheckedChange={(enhanced) => update({ enhanced })}
            />
          }
        />
      </SettingsSection>
      <SettingsSection title={gt`Agent integration`}>
        {toggle("autoContext", gt`Automatic context`)}
        {automatic && (
          <>
            {toggle("includeHistory", gt`Include Git history`)}
            {toggle("includeTests", gt`Include tests`)}
            {toggle("includeConventions", gt`Include conventions`)}
          </>
        )}
        {toggle("compactionReferences", gt`Preserve references during compaction`)}
      </SettingsSection>
    </>
  );
}
