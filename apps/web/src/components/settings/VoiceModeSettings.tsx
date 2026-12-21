import { useAtomValue } from "@effect/atom-react";
import type {
  EnvironmentId,
  VoiceModeLiveModel,
  VoiceModelRanking,
  VoiceModelRankingEntry,
} from "@t3tools/contracts";
import { isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";
import { msg, T, useGT, useLocale, useMessages, type Msg } from "gt-react";
import { EyeIcon, EyeOffIcon, RefreshCwIcon } from "lucide-react";
import { useEffect, useState } from "react";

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

const MODELS_PER_CLASS = 4;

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

  const fetchRanking = async (refresh: boolean) => {
    const result = await getRanking({
      environmentId: props.environmentId,
      input: refresh ? { refresh: true } : {},
    });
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

  const ranking = state.ranking;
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
  const excluded = new Set(voiceMode.excludedModels);
  const toggleExcluded = (key: string) =>
    updateSettings({
      voiceMode: {
        excludedModels: excluded.has(key)
          ? voiceMode.excludedModels.filter((candidate) => candidate !== key)
          : [...voiceMode.excludedModels, key],
      },
    });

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
                      updateSettings({
                        voiceMode: {
                          providers: {
                            ...voiceMode.providers,
                            [provider.providerInstanceId]: enabled,
                          },
                        },
                      })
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
              excluded={excluded}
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

function RankingTable(props: {
  ranking: VoiceModelRanking;
  excluded: ReadonlySet<string>;
  disabled: boolean;
  onToggleExcluded: (key: string) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const empty =
    RANKING_CLASSES.every(({ id }) => props.ranking.classes[id].length === 0) &&
    props.ranking.unranked.length === 0;
  if (empty) {
    return (
      <p className="text-xs text-muted-foreground">
        <T>No models are available for voice mode on this environment.</T>
      </p>
    );
  }
  const row = (entry: VoiceModelRankingEntry, position: number | null) => {
    const key = voiceModeModelKey(entry);
    const isExcluded = props.excluded.has(key);
    const toggleLabel = isExcluded
      ? gt`Offer ${{ model: entry.label }} to the live agent again`
      : gt`Do not offer ${{ model: entry.label }} to the live agent`;
    const percent = entry.quality === null ? null : Math.round(entry.quality * 100);
    return (
      <li key={key} className={cn("flex items-start gap-2", isExcluded && "opacity-50")}>
        {position === null ? null : (
          <span
            aria-hidden
            className={cn(
              "mt-0.5 grid size-4 shrink-0 place-items-center rounded-full text-3xs font-medium tabular-nums",
              position === 1 ? "bg-info/16 text-info-foreground" : "text-muted-foreground",
            )}
          >
            {position}
          </span>
        )}
        <div className="min-w-0 flex-1">
          <p className={cn("truncate text-sm leading-5", isExcluded && "line-through")}>
            {entry.label}
          </p>
          <p className="flex items-center gap-x-1.5 text-xs leading-4 text-muted-foreground tabular-nums">
            <span className="truncate">{entry.providerName}</span>
            {entry.usageLeftPercent === undefined ? null : (
              <span
                className={cn("shrink-0", entry.usageLeftPercent < 20 && "text-warning-foreground")}
              >{gt`${{ left: entry.usageLeftPercent }}% usage left`}</span>
            )}
          </p>
          <p className="flex flex-wrap items-center gap-x-1.5 text-xs leading-4 text-muted-foreground tabular-nums">
            {percent === null ? null : <span>{gt`${{ percent }}% quality`}</span>}
            {entry.speedRank === null ? null : (
              <span>{gt`speed #${{ rank: entry.speedRank }}`}</span>
            )}
            {entry.qualitySource === "predecessor" ? (
              <Badge variant="outline" size="sm">
                {gt({ context: "quality estimated from an older model" })`Estimated`}
              </Badge>
            ) : null}
            {percent === null && position !== null ? (
              <Badge variant="outline" size="sm">
                {gt({ context: "a model without a public benchmark score" })`No public score`}
              </Badge>
            ) : null}
          </p>
          {percent === null ? null : (
            <div aria-hidden className="mt-1 h-0.5 overflow-hidden rounded-full bg-muted">
              <div className="h-full rounded-full bg-info/70" style={{ width: `${percent}%` }} />
            </div>
          )}
        </div>
        <SharedTooltipTrigger
          label={toggleLabel}
          render={
            <Button
              type="button"
              size="icon-xs"
              variant="ghost-muted"
              aria-label={toggleLabel}
              aria-pressed={isExcluded}
              disabled={props.disabled}
              onClick={() => props.onToggleExcluded(key)}
            >
              {isExcluded ? <EyeOffIcon /> : <EyeIcon />}
            </Button>
          }
        />
      </li>
    );
  };
  return (
    <div className="@container space-y-2">
      <div className="grid gap-2 @2xl:grid-cols-3">
        {RANKING_CLASSES.map(({ id, label, hint }) => {
          const classEntries = props.ranking.classes[id].slice(0, MODELS_PER_CLASS);
          return (
            <section
              key={id}
              aria-label={messages(label)}
              className="rounded-xl border border-border/70 bg-muted/24 p-3"
            >
              <h4 className="text-sm font-medium">{messages(label)}</h4>
              <p className="mb-2.5 text-xs text-muted-foreground">{messages(hint)}</p>
              {classEntries.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  <T>No model qualifies yet.</T>
                </p>
              ) : (
                <ol className="space-y-2.5">
                  {classEntries.map((entry, index) => row(entry, index + 1))}
                </ol>
              )}
            </section>
          );
        })}
      </div>
      {props.ranking.unranked.length > 0 ? (
        <section
          aria-label={gt`New, not rated yet`}
          className="rounded-xl border border-dashed border-border/70 p-3"
        >
          <h4 className="text-sm font-medium">
            <T>New, not rated yet</T>
          </h4>
          <p className="mb-2.5 text-xs text-muted-foreground">
            <T>The live agent uses these only when you name them.</T>
          </p>
          <ul className="grid gap-x-4 gap-y-2.5 @2xl:grid-cols-3">
            {props.ranking.unranked.map((entry) => row(entry, null))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
