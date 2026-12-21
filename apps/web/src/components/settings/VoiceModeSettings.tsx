import { useAtomValue } from "@effect/atom-react";
import type {
  EnvironmentId,
  VoiceModeLiveModel,
  VoiceModelRanking,
  VoiceModelRankingEntry,
} from "@t3tools/contracts";
import { isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";
import { msg, T, useGT, useLocale, useMessages, type Msg } from "gt-react";
import { ChevronRightIcon, EyeIcon, EyeOffIcon, RefreshCwIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import {
  updateClientSettings,
  useClientSettings,
  useEnvironmentSettings,
  useUpdateEnvironmentSettings,
} from "../../hooks/useSettings";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { useStableCallback } from "~/hooks/useStableCallback";
import { cn } from "~/lib/utils";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Skeleton } from "../ui/skeleton";
import { Switch } from "../ui/switch";
import { SpeechPauseExample } from "./ChatSettingExamples";
import { SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

const PAUSE_CHOICES: ReadonlyArray<{ value: number; label: string | Msg }> = [
  { value: 700, label: msg("Short (0.7 s)") },
  { value: 1000, label: msg("Normal (1 s)") },
  { value: 1600, label: msg("Long (1.6 s)") },
  { value: 2500, label: msg("Very long (2.5 s)") },
];

const RANKING_CLASSES: ReadonlyArray<{
  id: keyof VoiceModelRanking["classes"];
  label: string | Msg;
  hint: string | Msg;
}> = [
  {
    id: "quick",
    label: msg({ context: "voice mode model class" })`Quick`,
    hint: msg("Lookups, research and collecting facts"),
  },
  {
    id: "standard",
    label: msg({ context: "voice mode model class" })`Standard`,
    hint: msg("Everyday coding and analysis"),
  },
  {
    id: "heavy",
    label: msg({ context: "voice mode model class" })`Heavy`,
    hint: msg("Hard problems and risky changes"),
  },
];

function voiceModeModelKey(entry: Pick<VoiceModelRankingEntry, "providerInstanceId" | "model">) {
  return `${entry.providerInstanceId}/${entry.model}`;
}

function liveModelValue(liveModel: VoiceModeLiveModel): string {
  return typeof liveModel === "string" ? liveModel : `${liveModel.instanceId}/${liveModel.model}`;
}

/** Device setting: how long a silence ends a spoken sentence. */
export function VoiceModePauseRow() {
  const gt = useGT();
  const messages = useMessages();
  const setting = useSearchableSetting();
  const pauseMs = useClientSettings((settings) => settings.voiceModePauseMs);
  const choice = PAUSE_CHOICES.find((candidate) => candidate.value === pauseMs);
  return (
    <SettingsRow
      {...setting("voice-mode-pause")}
      devicePreference
      description={gt`How long you stay silent before voice mode sends the sentence.`}
      control={
        <Select
          value={String(pauseMs)}
          onValueChange={(value) => {
            if (value) void updateClientSettings({ voiceModePauseMs: Number(value) });
          }}
        >
          <SelectTrigger size="sm" aria-label={gt`Pause before sending`}>
            <SelectValue>
              {choice ? messages(choice.label) : gt`${{ seconds: pauseMs / 1000 }} s`}
            </SelectValue>
          </SelectTrigger>
          <SelectPopup align="end" alignItemWithTrigger={false}>
            {PAUSE_CHOICES.map((candidate) => (
              <SelectItem key={candidate.value} value={String(candidate.value)}>
                {messages(candidate.label)}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      }
    >
      <SpeechPauseExample label={setting("voice-mode-pause").title} pauseMs={pauseMs} />
    </SettingsRow>
  );
}

type RankingState =
  | { readonly status: "loading"; readonly ranking: VoiceModelRanking | null }
  | { readonly status: "ready"; readonly ranking: VoiceModelRanking }
  | { readonly status: "error"; readonly ranking: VoiceModelRanking | null };

/** Environment settings of the live agent: its model, fast tiers, delegation and the model table. */
export function VoiceModeEnvironmentSettings(props: {
  readonly environmentId: EnvironmentId;
  readonly disabled: boolean;
}) {
  const gt = useGT();
  const setting = useSearchableSetting();
  const config = useAtomValue(serverEnvironment.configValueAtom(props.environmentId));
  const supported = config?.environment.capabilities.supportsVoiceMode === true;
  const voiceMode = useEnvironmentSettings(props.environmentId, (settings) => settings.voiceMode);
  const updateSettings = useUpdateEnvironmentSettings(props.environmentId);
  const canRank = useAtomValue(
    serverEnvironment.getVoiceModelRanking.permissionAtom(props.environmentId),
  );
  const getRanking = useAtomCommand(serverEnvironment.getVoiceModelRanking, {
    reportFailure: false,
  });
  const [state, setState] = useState<RankingState>({ status: "loading", ranking: null });
  const available = supported && !props.disabled;

  const latestRequest = useRef(0);
  const fetchRanking = async (refresh: boolean) => {
    const request = ++latestRequest.current;
    const result = await getRanking({
      environmentId: props.environmentId,
      input: refresh ? { refresh: true } : {},
    });
    if (request !== latestRequest.current) return;
    if (result._tag === "Success") setState({ status: "ready", ranking: result.value });
    else if (!isAtomCommandInterrupted(result))
      setState((previous) => ({ status: "error", ranking: previous.ranking }));
  };
  const fetchRankingStable = useStableCallback(fetchRanking);
  const refresh = () => {
    setState((previous) => ({ status: "loading", ranking: previous.ranking }));
    void fetchRanking(true);
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetches the environment's model ranking over RPC once the section can show it
  useEffect(() => {
    if (available && canRank) void fetchRankingStable(false);
  }, [available, canRank, fetchRankingStable]);

  if (!supported) {
    return (
      <SettingsRow
        {...setting("voice-mode-live-model")}
        description={gt`This environment does not support voice mode. Update its server to use it.`}
      />
    );
  }

  const excluded = new Set(voiceMode.excludedModels);
  const eligible = (entry: VoiceModelRankingEntry) =>
    voiceMode.providers[entry.providerInstanceId] !== false &&
    !excluded.has(voiceModeModelKey(entry));
  const ranking = state.ranking && {
    ...state.ranking,
    classes: {
      quick: state.ranking.classes.quick.filter(eligible),
      standard: state.ranking.classes.standard.filter(eligible),
      heavy: state.ranking.classes.heavy.filter(eligible),
    },
    unranked: state.ranking.unranked.filter(eligible),
  };
  const entries = ranking
    ? [
        ...ranking.classes.quick,
        ...ranking.classes.standard,
        ...ranking.classes.heavy,
        ...ranking.unranked,
      ]
    : [];
  const fixedModels = new Map(entries.map((entry) => [voiceModeModelKey(entry), entry]));
  const liveModel = liveModelValue(voiceMode.liveModel);
  const fixedLabel = (value: string) => {
    const entry = fixedModels.get(value);
    return entry ? `${entry.label} · ${entry.providerName}` : value;
  };
  const reloadRanking = () => {
    if (available && canRank) void fetchRankingStable(false);
  };
  const toggleExcluded = (key: string) =>
    updateSettings(
      {
        voiceMode: {
          excludedModels: excluded.has(key)
            ? voiceMode.excludedModels.filter((candidate) => candidate !== key)
            : [...voiceMode.excludedModels, key],
        },
      },
      { onSaved: reloadRanking },
    );

  return (
    <>
      <SettingsRow
        {...setting("voice-mode-live-model")}
        description={
          liveModel === "chat"
            ? gt`The chat’s own agent leads the conversation and hands longer work to other agents.`
            : liveModel === "auto"
              ? gt`The fastest suitable model of the chat’s provider answers first. It reacts sooner and understands less.`
              : gt`The live agent always uses this model.`
        }
        control={
          <Select
            value={liveModel}
            disabled={!available}
            onValueChange={(value) => {
              if (!value) return;
              const entry = fixedModels.get(value);
              const next: VoiceModeLiveModel | null =
                value === "auto" || value === "chat"
                  ? value
                  : entry
                    ? { instanceId: entry.providerInstanceId, model: entry.model }
                    : null;
              if (next) updateSettings({ voiceMode: { liveModel: next } });
            }}
          >
            <SelectTrigger size="sm" aria-label={gt`Live model`}>
              <SelectValue>
                {liveModel === "chat"
                  ? gt`Chat’s model`
                  : liveModel === "auto"
                    ? gt({ context: "voice mode live model" })`Fastest model`
                    : fixedLabel(liveModel)}
              </SelectValue>
            </SelectTrigger>
            <SelectPopup align="end" alignItemWithTrigger={false}>
              <SelectItem value="chat">{gt`Chat’s model`}</SelectItem>
              <SelectItem value="auto">
                {gt({ context: "voice mode live model" })`Fastest model`}
              </SelectItem>
              {[...fixedModels.keys()].map((key) => (
                <SelectItem key={key} value={key}>
                  {fixedLabel(key)}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        }
      />
      <SettingsRow
        title={gt`Allow faster service tiers`}
        description={gt`Fast tiers answer sooner but can use more of a plan’s limit or cost extra.`}
        control={
          <Switch
            aria-label={gt`Allow faster service tiers`}
            checked={voiceMode.allowFast}
            disabled={!available}
            onCheckedChange={(allowFast) => updateSettings({ voiceMode: { allowFast } })}
          />
        }
      />
      <SettingsRow
        {...setting("voice-mode-providers")}
        description={gt`Every provider you have set up takes part. Switch one off to keep the live agent from delegating to it. Providers billed per use cost extra.`}
      >
        {ranking && ranking.providers.length > 0 ? (
          <ul className="mt-3 space-y-2 pb-2">
            {ranking.providers.map((provider) => {
              const checked =
                voiceMode.providers[provider.providerInstanceId] ?? provider.defaultAllowed;
              return (
                <li key={provider.providerInstanceId} className="flex items-center gap-3">
                  <span className="min-w-0 flex-1 truncate text-sm">{provider.displayName}</span>
                  {provider.defaultAllowed ? null : (
                    <span className="text-xs text-muted-foreground">{gt`Off by default`}</span>
                  )}
                  <Switch
                    aria-label={gt`Let the live agent delegate to ${{ provider: provider.displayName }}`}
                    checked={checked}
                    disabled={!available}
                    onCheckedChange={(enabled) =>
                      updateSettings(
                        {
                          voiceMode: {
                            providers: {
                              ...voiceMode.providers,
                              [provider.providerInstanceId]: enabled,
                            },
                          },
                        },
                        { onSaved: reloadRanking },
                      )
                    }
                  />
                </li>
              );
            })}
          </ul>
        ) : null}
      </SettingsRow>
      <SettingsRow
        {...setting("voice-mode-models")}
        description={<RankingSummary fetchedAt={ranking?.fetchedAt ?? null} />}
        control={
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!available || !canRank || state.status === "loading"}
            onClick={refresh}
          >
            <RefreshCwIcon aria-hidden />
            <T>Refresh</T>
          </Button>
        }
      >
        <div className="mt-3 space-y-3 pb-2">
          {state.status === "loading" && ranking === null ? (
            <Skeleton shape="card" className="h-24 w-full" />
          ) : null}
          {state.status === "error" ? (
            <p className="text-xs text-destructive-foreground">
              <T>Could not load the model ranking.</T>
            </p>
          ) : null}
          {ranking ? (
            <RankingTable
              ranking={ranking}
              excluded={voiceMode.excludedModels.map((key) => {
                const separator = key.indexOf("/");
                const instanceId = separator < 0 ? "" : key.slice(0, separator);
                const slug = key.slice(separator + 1);
                const provider = config.providers.find((item) => item.instanceId === instanceId);
                return {
                  key,
                  label: provider?.models.find((model) => model.slug === slug)?.name ?? slug,
                  providerName: provider?.displayName ?? instanceId,
                };
              })}
              disabled={!available}
              onToggleExcluded={toggleExcluded}
            />
          ) : null}
          <p className="text-xs text-muted-foreground">
            <T>
              Quality:{" "}
              <a
                className="underline"
                href="https://artificialanalysis.ai"
                target="_blank"
                rel="noreferrer"
              >
                Artificial Analysis
              </a>
              . Speed and prices:{" "}
              <a
                className="underline"
                href="https://openrouter.ai/models"
                target="_blank"
                rel="noreferrer"
              >
                OpenRouter
              </a>
              .
            </T>
          </p>
        </div>
      </SettingsRow>
    </>
  );
}

function RankingSummary(props: { fetchedAt: string | null }) {
  const gt = useGT();
  const locale = useLocale();
  if (props.fetchedAt === null)
    return gt`The live agent delegates to the first model of each class. The provider with the most usage left comes first.`;
  const date = new Date(props.fetchedAt).toLocaleDateString(locale, { dateStyle: "medium" });
  return gt`The live agent delegates to the first model of each class. The provider with the most usage left comes first. Benchmarks from ${{ date }}.`;
}

interface ModelVisibility {
  disabled: boolean;
  onToggleExcluded: (key: string) => void;
}

interface ExcludedModel {
  key: string;
  label: string;
  providerName: string;
}

function ModelRow({
  entry,
  position,
  disabled,
  onToggleExcluded,
}: ModelVisibility & {
  entry: VoiceModelRankingEntry | ExcludedModel;
  position?: number;
}) {
  const gt = useGT();
  const excluded = "key" in entry;
  const key = excluded ? entry.key : voiceModeModelKey(entry);
  const model = entry.providerName ? `${entry.label} · ${entry.providerName}` : entry.label;
  const action = excluded
    ? gt`Offer ${{ model }} to the live agent again`
    : gt`Do not offer ${{ model }} to the live agent`;
  return (
    <li className="flex min-w-0 items-center gap-2 py-2.5">
      {position !== undefined && (
        <span
          aria-hidden
          className={cn(
            "grid size-5 shrink-0 place-items-center rounded-full text-xs font-medium tabular-nums",
            position === 1 ? "bg-info/12 text-info-foreground" : "text-muted-foreground",
          )}
        >
          {position}
        </span>
      )}
      <div className="grid min-w-0 flex-1 gap-x-3 gap-y-0.5 text-xs text-muted-foreground tabular-nums @min-[26rem]:grid-cols-[minmax(0,1fr)_auto]">
        <div className="min-w-0">
          <p
            className={cn("text-sm wrap-anywhere text-foreground", position === 1 && "font-medium")}
          >
            {entry.label}
          </p>
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span className="wrap-anywhere">{entry.providerName}</span>
            {!excluded && entry.usageLeftPercent !== undefined && (
              <span
                className={cn(
                  "border-s border-border ps-2",
                  position !== undefined &&
                    entry.usageLeftPercent < 20 &&
                    "text-warning-foreground",
                )}
              >
                {gt`${{ left: entry.usageLeftPercent }}% usage left`}
              </span>
            )}
          </div>
        </div>
        {!excluded && position !== undefined && (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 @min-[26rem]:flex-col @min-[26rem]:items-end @min-[26rem]:justify-center">
            <div className="flex flex-wrap items-center gap-1.5">
              {entry.qualitySource === "predecessor" && (
                <Badge variant="outline" size="sm">
                  {gt({ context: "quality estimated from an older model" })`Estimated`}
                </Badge>
              )}
              {entry.quality === null ? (
                <span>{gt({
                  context: "a model without a public benchmark score",
                })`No public score`}</span>
              ) : (
                <span className="text-foreground">{gt`${{ percent: Math.round(entry.quality * 100) }}% quality`}</span>
              )}
            </div>
            {entry.speedRank !== null && <span>{gt`speed #${{ rank: entry.speedRank }}`}</span>}
          </div>
        )}
      </div>
      <SharedTooltipTrigger
        label={action}
        render={
          <Button
            type="button"
            size="icon-xs"
            variant="ghost-muted"
            aria-label={action}
            disabled={disabled}
            onClick={() => onToggleExcluded(key)}
          >
            {excluded ? <EyeOffIcon /> : <EyeIcon />}
          </Button>
        }
      />
    </li>
  );
}

function RankingClass({
  label,
  hint,
  entries,
  ...visibility
}: ModelVisibility & {
  label: string;
  hint: string;
  entries: readonly VoiceModelRankingEntry[];
}) {
  const [expanded, setExpanded] = useState(false);
  const hasAlternatives = entries.length > 1;
  const heading = (
    <>
      <ChevronRightIcon
        aria-hidden
        className={cn(
          "mt-0.5 size-4 shrink-0 text-muted-foreground",
          expanded && "rotate-90",
          !hasAlternatives && "invisible",
        )}
      />
      <span className="grid min-w-0 gap-0.5">
        <span className="text-sm font-medium">{label}</span>
        <span className="text-xs text-muted-foreground">{hint}</span>
      </span>
    </>
  );
  return (
    <section
      aria-label={label}
      className="grid min-w-0 items-start gap-x-4 px-3 py-1 @min-[38rem]:grid-cols-[34%_minmax(0,1fr)]"
    >
      {hasAlternatives ? (
        <button
          type="button"
          className="flex w-full cursor-pointer gap-2 rounded-md py-2.5 text-start hover:bg-muted/40 focus-visible:outline-2 focus-visible:outline-ring"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {heading}
        </button>
      ) : (
        <h4 className="flex gap-2 py-2.5">{heading}</h4>
      )}
      {entries.length === 0 ? (
        <p className="self-center pb-2 ps-7 text-xs text-muted-foreground @min-[38rem]:pb-0">
          <T>No model qualifies yet.</T>
        </p>
      ) : (
        <ol className="min-w-0 divide-y divide-border/50">
          {(expanded ? entries : entries.slice(0, 1)).map((entry, index) => (
            <ModelRow
              key={voiceModeModelKey(entry)}
              entry={entry}
              position={index + 1}
              {...visibility}
            />
          ))}
        </ol>
      )}
    </section>
  );
}

function UnrankedModels({
  entries,
  ...visibility
}: ModelVisibility & { entries: readonly VoiceModelRankingEntry[] }) {
  const gt = useGT();
  const [query, setQuery] = useState("");
  const needle = query.trim().toLocaleLowerCase();
  const shown = needle
    ? entries.filter((entry) =>
        [entry.label, entry.providerName, entry.model].some((value) =>
          value.toLocaleLowerCase().includes(needle),
        ),
      )
    : entries;
  return (
    <div className="grid min-w-0 gap-2 px-3 pb-2">
      <p className="text-xs text-muted-foreground">
        <T>The live agent uses these only when you name them.</T>
      </p>
      {entries.length > 8 || query ? (
        <Input
          type="search"
          size="sm"
          placeholder={gt`Search models`}
          aria-label={gt`Search models`}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      ) : null}
      {shown.length === 0 ? (
        <p className="py-2 text-xs text-muted-foreground">
          <T>No models match.</T>
        </p>
      ) : (
        <ul className="max-h-64 divide-y divide-border/50 overflow-y-auto overscroll-contain">
          {shown.map((entry) => (
            <ModelRow key={voiceModeModelKey(entry)} entry={entry} {...visibility} />
          ))}
        </ul>
      )}
    </div>
  );
}

function RankingTable({
  ranking,
  excluded,
  ...visibility
}: ModelVisibility & {
  ranking: VoiceModelRanking;
  excluded: readonly ExcludedModel[];
}) {
  const gt = useGT();
  const messages = useMessages();
  const [showUnranked, setShowUnranked] = useState(false);
  const empty =
    RANKING_CLASSES.every(({ id }) => ranking.classes[id].length === 0) &&
    ranking.unranked.length === 0;
  return (
    <div className="@container grid min-w-0 gap-2">
      {empty ? (
        <p className="text-xs text-muted-foreground">
          <T>No models are available for voice mode on this environment.</T>
        </p>
      ) : (
        <div className="min-w-0 divide-y divide-border/70 rounded-xl border border-border/70">
          {RANKING_CLASSES.map(({ id, label, hint }) => (
            <RankingClass
              key={id}
              label={messages(label)}
              hint={messages(hint)}
              entries={ranking.classes[id]}
              {...visibility}
            />
          ))}
        </div>
      )}
      {ranking.unranked.length > 0 && (
        <section
          aria-label={gt`New, not rated yet`}
          className="min-w-0 rounded-xl border border-border/70"
        >
          <button
            type="button"
            aria-expanded={showUnranked}
            className="flex w-full cursor-pointer items-center gap-2 rounded-xl px-3 py-2.5 text-start text-sm hover:bg-muted/40 focus-visible:outline-2 focus-visible:outline-ring"
            onClick={() => setShowUnranked(!showUnranked)}
          >
            <ChevronRightIcon
              aria-hidden
              className={cn("size-4 text-muted-foreground", showUnranked && "rotate-90")}
            />
            <T>New, not rated yet</T>
            <Badge variant="secondary">{ranking.unranked.length}</Badge>
          </button>
          {showUnranked && <UnrankedModels entries={ranking.unranked} {...visibility} />}
        </section>
      )}
      {excluded.length > 0 && (
        <section className="min-w-0 rounded-xl border border-border/70 px-3 py-2.5">
          <h4 className="mb-1 text-sm font-medium">
            <T>Excluded</T>
          </h4>
          <ul className="max-h-56 divide-y divide-border/50 overflow-y-auto">
            {excluded.map((model) => (
              <ModelRow key={model.key} entry={model} {...visibility} />
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
