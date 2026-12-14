import {
  AuthOrchestrationOperateScope,
  resolveBetterT3FeatureFlag,
  type EnvironmentId,
} from "@t3tools/contracts";
import { useEnvironmentSettings } from "../../hooks/useSettings";
import { useEnvironmentScope } from "../../state/session";
import { useEnvironment } from "../../state/environments";
import { resolveAssemblyAiVoiceInputAvailability } from "./voiceInputAvailability";
import { useEffect } from "react";
import { useGT } from "gt-react";
import { useVoiceTranscriptionDestination } from "../../speech/useEnvironmentSpeechInput";
import {
  type VoiceInputSession,
  useActiveDraftVoiceSession,
  useRetainedVoiceInputSession,
  useVoiceInputSessionActivity,
  useVoiceInputSessionSnapshot,
  useVoiceOwnerPresented,
} from "../../speech/voiceInputSession";
import { Button } from "../ui/button";
import { ComposerSpeechRecordingPill } from "./ComposerSpeechButton";

/**
 * Keeps the chosen destination's dictation alive across navigation and, while the draft it
 * records into is off screen, shows it so it can be finished, cancelled, or returned to.
 */
export function GlobalVoiceInputIndicator({ hidden = false }: { hidden?: boolean }) {
  const gt = useGT();
  const destination = useVoiceTranscriptionDestination();
  const chosenSession = useRetainedVoiceInputSession({
    ...destination,
    provider: destination.providerVoice !== undefined,
  });
  const activeSession = useActiveDraftVoiceSession();
  const activeStillChosen =
    destination.offerFirstRunSetup === true || activeSession?.key.grantId === destination.grantId;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels a recording if its destination was switched while its editor was detached
  useEffect(() => {
    if (!activeStillChosen) activeSession?.cancel();
  }, [activeSession, activeStillChosen]);
  const guard = activeSession?.key.assemblyAiEnvironmentId ? (
    <AssemblyAiRecordingGuard
      session={activeSession}
      environmentId={activeSession.key.assemblyAiEnvironmentId}
    />
  ) : null;
  const session = activeSession ?? chosenSession;
  const { state, target, recordingStartedAt } = useVoiceInputSessionSnapshot(session);
  const presented = useVoiceOwnerPresented(target?.ownerKey ?? null);
  const { level, waveform } = useVoiceInputSessionActivity(
    hidden || presented ? null : session,
    target?.ownerKey ?? null,
  );
  if (hidden || !session || !target || state.phase === "idle" || presented) return guard;

  return (
    <>
      {guard}
      <div className="pointer-events-none fixed inset-x-0 top-3 z-100 flex justify-center px-4">
        <div className="pointer-events-auto flex max-w-full items-center gap-1 rounded-full bg-popover p-0.5 shadow-lg/5 [-webkit-app-region:no-drag]">
          <Button
            type="button"
            size="sm-pill"
            variant="ghost"
            disabled={!target.open}
            onClick={() => target.open?.()}
            className="min-w-0 shrink"
          >
            <span className="truncate">{target.label ?? gt`Untitled thread`}</span>
          </Button>
          <ComposerSpeechRecordingPill
            state={state}
            progress={null}
            level={level}
            waveform={waveform}
            recordingStartedAt={recordingStartedAt}
            onStart={() => void session.start(target)}
            onStop={() => void session.stop()}
            onCancel={() => session.cancel()}
            onSkipPostProcessing={() => session.skipPostProcessing()}
          />
        </div>
      </div>
    </>
  );
}

function AssemblyAiRecordingGuard({
  session,
  environmentId,
}: {
  session: VoiceInputSession;
  environmentId: EnvironmentId;
}) {
  const environment = useEnvironment(environmentId);
  const settings = useEnvironmentSettings(environmentId);
  const canStart = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const apiKey = settings.speechTranscription.assemblyAi.apiKey;
  const configured = resolveAssemblyAiVoiceInputAvailability({
    featureEnabled: resolveBetterT3FeatureFlag(settings.betterT3Environment, "voice.assemblyAi"),
    environmentSettingsVersion:
      environment?.serverConfig?.environment.capabilities.environmentSettingsVersion,
    apiKeyConfigured: apiKey.value.trim().length > 0 || apiKey.valueRedacted === true,
  }).configured;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a detached recording must not outlive the captured environment's grant
  useEffect(() => {
    if (!canStart || !configured || environment?.connection.phase !== "connected") session.cancel();
  }, [canStart, configured, environment?.connection.phase, session]);
  return null;
}
