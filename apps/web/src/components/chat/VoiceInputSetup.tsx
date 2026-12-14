import { T, Var, useGT, useLocale } from "gt-react";
import { MicrophonePicker } from "./MicrophonePicker";
import type {
  EnvironmentId,
  EnvironmentSpeechModel,
  EnvironmentSpeechStatus,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { CircleAlertIcon, MicIcon } from "lucide-react";
import { useEnvironment } from "../../state/environments";
import { AuthSettingsWriteScope } from "@t3tools/contracts";
import { speechModelDownloadPercent } from "@t3tools/shared/speech";
import { useEnvironmentScope } from "../../state/session";
import { languageLabel } from "../settings/SpeechLanguageSelect";
import { Button } from "../ui/button";
import { Dialog } from "../ui/dialog";
import { WizardFooter, WizardHeader, WizardPanel, WizardPopup } from "../ui/wizard";

export function VoiceInputSetup(props: {
  environmentId: EnvironmentId | null;
  open: boolean;
  step: number;
  status: EnvironmentSpeechStatus | null;
  model: EnvironmentSpeechModel | null;
  /** The language the offered model was chosen for. */
  language: string | null;
  downloading: boolean;
  error: string | null;
  onOpenChange(open: boolean): void;
  onRetryCatalog: (() => void) | null;
  onDownload(): void;
  onCancelDownload(): void;
  onStartRecording(): void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const navigate = useNavigate();
  const environment = useEnvironment(props.environmentId);
  const languageName = props.language ? languageLabel(props.language, locale) : null;
  const canManage = useEnvironmentScope(props.environmentId, AuthSettingsWriteScope);
  const status = props.status?.supported ? props.status : null;
  const model = props.model;
  const progress =
    model?.downloaded === undefined
      ? null
      : speechModelDownloadPercent(model.downloaded, model.size);
  const openSettings = (hash: string) => {
    props.onOpenChange(false);
    void navigate({ to: "/settings/better-t3", search: { category: "voice" }, hash });
  };

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <WizardPopup>
        <WizardHeader
          title={props.step === 0 ? gt`Set up voice input` : gt`Voice input is ready`}
          description={
            props.step === 0
              ? environment?.label != null
                ? gt`Download a speech model once. Your audio is transcribed on ${{ destination: environment.label }}.`
                : gt`Download a speech model once. Your audio is transcribed on your transcription environment.`
              : gt`Pick a microphone, then start talking.`
          }
        />
        <WizardPanel step={props.step}>
          {props.step === 0 ? (
            <section className="space-y-3 text-sm">
              {model ? (
                <div className="space-y-3 rounded-lg border border-border/70 bg-card/60 p-3">
                  <div className="flex items-baseline justify-between gap-3">
                    <h3 className="min-w-0 truncate font-medium">{model.name}</h3>
                    <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                      {gt`${{ size: Math.round(model.size / 1024 / 1024) }} MB`}
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {model.recommended && props.language ? (
                      <T>
                        Recommended for <Var>{languageName}</Var>. Includes a 1.2 MB silence
                        detector.
                      </T>
                    ) : (
                      <T>Includes a 1.2 MB silence detector.</T>
                    )}
                  </p>
                  {props.downloading ? (
                    <div role="status" className="space-y-1.5">
                      <div
                        role="progressbar"
                        aria-label={gt`Speech model download progress`}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={progress ?? undefined}
                        className="h-1 overflow-hidden rounded-full bg-muted"
                      >
                        <div
                          className="h-full bg-primary transition-[width] duration-200"
                          style={{ width: `${progress ?? 0}%` }}
                        />
                      </div>
                      <p className="text-xs text-muted-foreground tabular-nums">
                        {model.state === "verifying"
                          ? gt`Verifying…`
                          : progress === null
                            ? gt`Starting download…`
                            : gt`${{ progress }}% downloaded`}
                      </p>
                    </div>
                  ) : null}
                </div>
              ) : !props.error ? (
                <p role="status" className="text-muted-foreground">
                  <T>Loading transcription models…</T>
                </p>
              ) : null}
              {props.error ? (
                <p role="alert" className="flex items-start gap-1.5 text-destructive">
                  <CircleAlertIcon aria-hidden className="mt-0.5 size-3.5 shrink-0" />
                  {props.error}
                </p>
              ) : null}
            </section>
          ) : (
            <MicrophonePicker active={props.open && props.step === 1} />
          )}
        </WizardPanel>
        {props.step === 0 ? (
          <WizardFooter
            leading={
              <Button variant="ghost" onClick={() => openSettings("speech-models")}>
                {model ? gt`Other models` : gt`Choose a model`}
              </Button>
            }
          >
            {props.onRetryCatalog ? (
              <Button onClick={props.onRetryCatalog}>
                <T>Retry loading models</T>
              </Button>
            ) : null}
            {props.downloading ? (
              <Button variant="outline" disabled={!canManage} onClick={props.onCancelDownload}>
                <T>Cancel download</T>
              </Button>
            ) : null}
            {model ? (
              <Button
                disabled={!canManage || props.downloading || !status}
                onClick={props.onDownload}
              >
                {props.downloading
                  ? gt`Downloading…`
                  : props.error
                    ? gt`Try again`
                    : canManage
                      ? gt`Download model`
                      : gt`Needs an admin to download`}
              </Button>
            ) : null}
          </WizardFooter>
        ) : (
          <WizardFooter
            leading={
              <Button variant="ghost" onClick={() => openSettings("")}>
                <T>Voice settings</T>
              </Button>
            }
          >
            <Button onClick={props.onStartRecording}>
              <MicIcon />
              <T>Start dictating</T>
            </Button>
          </WizardFooter>
        )}
      </WizardPopup>
    </Dialog>
  );
}
