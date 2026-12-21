import {
  cancelEnvironmentSpeechModelDownload,
  downloadEnvironmentSpeechModel,
  getEnvironmentSpeechModels,
  getEnvironmentSpeechStatus,
  getSpeechModelDownloadOutcome,
  resolveProviderVoiceRoute,
  selectEnvironmentSpeechModel,
  voiceInputBlocksSubmission,
} from "@t3tools/client-runtime/voice-input";
import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import { AuthOrchestrationOperateScope, CLOUD_SPEECH_LABELS } from "@t3tools/contracts";
import type {
  EnvironmentId,
  EnvironmentSpeechModel,
  EnvironmentSpeechStatus,
  ProjectId,
  ServerProvider,
  SpeechBenchmarkTier,
  SpeechTranscriptionOptions,
} from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { chooseSetupSpeechModel, resolveSpeechVocabulary } from "@t3tools/shared/speech";
import { useNavigate } from "@tanstack/react-router";
import * as Option from "effect/Option";
import { msg, useGT } from "gt-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { useStableCallback } from "~/hooks/useStableCallback";
import { toastManager } from "../components/ui/toast";
import { m } from "../i18n/messages";
import {
  useClientSettings,
  useClientSettingsHydrated,
  useEnvironmentSettings,
} from "../hooks/useSettings";
import { useEnvironment } from "../state/environments";
import { providersIgnoringCheckedAtAtom } from "../state/server";
import { useEnvironmentScope, usePreparedConnection } from "../state/session";
import { useAppleSpeechLocales } from "./appleSpeech";
import { preferredSpeechLanguages } from "./preferredSpeechLanguages";
import { runEnvironmentSpeech } from "./runEnvironmentSpeech";
import { chatProviderVoice, useAudioChoice } from "./voiceConsent";
import type { AssemblyAiVoiceInput } from "./assemblyAiVoiceInput";
import type { VoiceModeRoute } from "./voiceModeTranscribers";
import {
  IDLE_VOICE_STATE,
  presentVoiceOwner,
  useActiveDraftVoiceSession,
  useRetainedVoiceInputSession,
  useVoiceInputSessionActivity,
  useVoiceInputSessionSnapshot,
  type VoiceInputTarget,
} from "./voiceInputSession";

/** A product name, shown untranslated. */
export const APPLE_SPEECH_LABEL = "Apple Speech";
/** A product name, shown untranslated. */
export const ASSEMBLY_AI_LABEL = "AssemblyAI";

const INITIAL_SETUP = {
  open: false,
  step: 0,
  model: null as EnvironmentSpeechModel | null,
  language: null as string | null,
  downloading: false,
  catalogFailed: false,
  error: null as string | null,
};

// Every mounted editor shares one status probe per destination; starting a recording refreshes it.
const statusProbes = new WeakMap<PreparedConnection, Promise<EnvironmentSpeechStatus>>();
function probeSpeechStatus(prepared: PreparedConnection, refresh = false) {
  const cached = refresh ? undefined : statusProbes.get(prepared);
  if (cached) return cached;
  const probe = runEnvironmentSpeech(getEnvironmentSpeechStatus(prepared));
  statusProbes.set(prepared, probe);
  probe.catch(() => {
    if (statusProbes.get(prepared) === probe) statusProbes.delete(prepared);
  });
  return probe;
}

type DraftInput = {
  readonly text: string;
  readonly selection: { readonly start: number; readonly end: number };
};

type HookInput = {
  readonly assemblyAi?: AssemblyAiVoiceInput | null | undefined;
  /**
   * The provider and model this draft goes to, for when providers handle voice. Editors without a
   * chat leave it out and use the first provider on their environment that can transcribe.
   */
  readonly chat?:
    | {
        readonly provider: ServerProvider | null;
        /** Null when the draft goes to several models at once. */
        readonly model: string | null;
        /** Adds a recording for the model to hear; null while the draft cannot take files. */
        readonly attachRecording: ((recording: File) => Promise<boolean>) | null;
      }
    | undefined;
  /** The draft's own environment. Optional transcript cleanup runs there, never on the audio destination. */
  readonly environmentId: EnvironmentId;
  /** The draft's project: its vocabulary on that environment and its name become recognition hints. */
  readonly projectId?: ProjectId | null | undefined;
  readonly projectName?: string | null | undefined;
  readonly ownerKey: string;
  readonly disabled?: boolean | undefined;
  /**
   * Until a destination is chosen, voice input is offered and its first gesture opens Voice
   * settings. False hides it instead, for editors whose draft would not survive the navigation.
   */
  readonly offerSetup?: boolean | undefined;
  /** False keeps the transcript off the cleanup provider even when cleanup is on; the model test uses it. */
  readonly cleanup?: boolean | undefined;
  readonly readDraft: () => DraftInput;
  readonly commitDraft: (
    text: string,
    selection: { readonly start: number; readonly end: number },
  ) => void;
  /** Names the draft in the indicator shown while a recording's editor is off screen. */
  readonly label?: string | null | undefined;
  /** False while the editor stays mounted out of sight, so the indicator still shows. */
  readonly presented?: boolean | undefined;
  /**
   * A draft that is stored outside its editor keeps recording when the editor shows another
   * owner or unmounts; the transcript lands in the stored draft instead.
   */
  readonly persistentDraft?:
    | {
        readonly readStoredText: () => string | null;
        readonly commitStoredText: (text: string) => void;
        readonly attachStoredRecording?: (recording: File) => Promise<boolean>;
        readonly open: () => void;
      }
    | undefined;
};

/**
 * Audio leaves this device only for the destination chosen in Voice settings, and a recording is
 * abandoned when that choice changes or its connection drops. "device" keeps it on this Mac.
 * Better T3 can override the choice and send audio to whatever the draft already talks to.
 */
export function useVoiceTranscriptionDestination() {
  const gt = useGT();
  const hydrated = useClientSettingsHydrated();
  const choice = useAudioChoice();
  const betterT3Device = useClientSettings((settings) => settings.betterT3Device);
  const providerVoice = (hydrated && chatProviderVoice(betterT3Device)) || undefined;
  const grant = providerVoice || choice === "off" ? null : choice;
  const appleSpeechAvailable = useAppleSpeechLocales().length > 0;
  const device = hydrated && grant?.destination.kind === "device";
  const assemblyAiEnvironmentId =
    hydrated && grant?.destination.kind === "assembly-ai" ? grant.destination.environmentId : null;
  const environmentId =
    hydrated &&
    grant &&
    grant.destination.kind !== "device" &&
    grant.destination.kind !== "assembly-ai"
      ? grant.destination.environmentId
      : null;
  const environment = useEnvironment(environmentId);
  const connection = Option.getOrNull(usePreparedConnection(environmentId));
  const canDictate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const cloud = grant?.destination.kind === "cloud" ? grant.destination : undefined;
  const provider = cloud?.provider;
  const model = cloud?.provider === "openrouter" ? cloud.model : undefined;
  const supported =
    environment?.serverConfig?.environment.capabilities[
      provider ? "cloudVoiceTranscription" : "voiceTranscription"
    ] === true;
  return {
    ...(hydrated && choice === null && !providerVoice ? { offerFirstRunSetup: true } : {}),
    environmentId,
    ...(device ? { device: true, onDevice: appleSpeechAvailable } : {}),
    ...(assemblyAiEnvironmentId ? { assemblyAiEnvironmentId } : {}),
    ...(providerVoice ? { providerVoice } : {}),
    ...(provider ? { cloudProvider: provider } : {}),
    ...(model ? { cloudModel: model } : {}),
    grantId: providerVoice?.grantId ?? grant?.id ?? null,
    label: device
      ? APPLE_SPEECH_LABEL
      : assemblyAiEnvironmentId
        ? ASSEMBLY_AI_LABEL
        : providerVoice
          ? gt`Chat’s provider`
          : provider && environment
            ? gt`${{ provider: CLOUD_SPEECH_LABELS[provider] }} via ${{ environment: environment.label }}`
            : (environment?.label ?? null),
    prepared: supported && canDictate ? connection : null,
  };
}

export function useEnvironmentSpeechInput(input: HookInput) {
  const gt = useGT();
  const navigate = useNavigate();
  const destination = useVoiceTranscriptionDestination();
  const prepared = destination.prepared;
  const onDevice = destination.onDevice === true;
  const providers = useAtomValue(providersIgnoringCheckedAtAtom(input.environmentId));
  const voiceProvider = input.chat
    ? input.chat.provider
    : (providers.find((candidate) => candidate.enabled && candidate.voiceInput?.transcription) ??
      null);
  const providerRoute = (mode: "dictation" | "live") =>
    destination.providerVoice
      ? resolveProviderVoiceRoute({
          mode,
          provider: voiceProvider,
          model: input.chat?.model,
          acceptsRecordings: input.chat?.attachRecording != null,
          assemblyAiFallback:
            destination.providerVoice.assemblyAiFallback && input.assemblyAi != null,
        })
      : null;
  const route = providerRoute("dictation");
  const provider =
    voiceProvider && (route === "audio-message" || route === "transcription")
      ? { route, instanceId: voiceProvider.instanceId }
      : null;
  // Until a method is chosen, a configured AssemblyAI streams through the draft's own environment.
  // The same environment is asked when it stands in for a provider without voice input.
  const assemblyAiEnvironmentId =
    destination.offerFirstRunSetup || route === "assembly-ai"
      ? input.environmentId
      : destination.assemblyAiEnvironmentId;
  const assemblyAi = input.assemblyAi != null && assemblyAiEnvironmentId !== undefined;
  const grantId = assemblyAi
    ? (destination.grantId ?? `assembly-ai:${input.environmentId}`)
    : destination.grantId;
  const cloudProvider = destination.cloudProvider;
  const cloudModel = destination.cloudModel;
  const draftCapabilities = useEnvironment(input.environmentId)?.serverConfig?.environment
    .capabilities;
  const originatingConnection = Option.getOrNull(usePreparedConnection(input.environmentId));
  const canOperateDraft = useEnvironmentScope(input.environmentId, AuthOrchestrationOperateScope);
  const cleanupPrepared =
    canOperateDraft &&
    (draftCapabilities?.voiceTranscription || draftCapabilities?.cloudVoiceTranscription)
      ? originatingConnection
      : null;
  const clientSettings = useClientSettings();
  const projectId = input.projectId ?? null;
  const projectWords = useEnvironmentSettings(
    input.environmentId,
    (settings) => resolveProjectSettings(settings, projectId).settings.speechProjectCustomWords,
  );
  const [status, setStatus] = useState<{
    readonly prepared: PreparedConnection;
    readonly value: EnvironmentSpeechStatus | null;
  } | null>(null);
  const [setup, setSetup] = useState(INITIAL_SETUP);
  const [previousDestination, setPreviousDestination] = useState({ prepared, grantId });
  const [previousOwner, setPreviousOwner] = useState({
    key: input.ownerKey,
    disabled: input.disabled,
  });
  if (previousDestination.prepared !== prepared || previousDestination.grantId !== grantId) {
    setPreviousDestination({ prepared, grantId });
    setSetup(INITIAL_SETUP);
  }
  if (previousOwner.key !== input.ownerKey || previousOwner.disabled !== input.disabled) {
    setPreviousOwner({ key: input.ownerKey, disabled: input.disabled });
    setSetup(INITIAL_SETUP);
  }

  const retainedSession = useRetainedVoiceInputSession({
    assemblyAi,
    assemblyAiEnvironmentId: assemblyAi ? assemblyAiEnvironmentId : undefined,
    provider: provider !== null,
    prepared,
    grantId,
    onDevice,
    cloudProvider,
    cloudModel,
  });
  const activeSession = useActiveDraftVoiceSession(input.ownerKey);
  const session = activeSession?.ownerKey === input.ownerKey ? activeSession : retainedSession;
  const snapshot = useVoiceInputSessionSnapshot(session);
  const owns = snapshot.target?.ownerKey === input.ownerKey;
  const activity = useVoiceInputSessionActivity(session, input.ownerKey);
  const state = owns ? snapshot.state : IDLE_VOICE_STATE;
  // One microphone: another draft's recording leaves this editor without voice input until it ends.
  const busyElsewhere =
    !owns && (activeSession !== null || voiceInputBlocksSubmission(snapshot.state));

  const startRequestRef = useRef(0);
  const latest = {
    input,
    clientSettings,
    cleanupPrepared,
    projectWords,
    session,
    provider,
    connection: originatingConnection,
  };
  const latestRef = useRef(latest);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes committed props before an async completion can read them through the session
  useLayoutEffect(() => {
    latestRef.current = latest;
  });
  const mountedRef = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- abandons this editor's pending work, and a recording that cannot outlive it, on unmount or a destination change
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      startRequestRef.current += 1;
      session?.ownerChanged(latestRef.current.input.ownerKey);
    };
  }, [session]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the global indicator this draft is on screen
  useEffect(
    () => (input.presented === false ? undefined : presentVoiceOwner(input.ownerKey)),
    [input.ownerKey, input.presented],
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- probes the chosen environment's speech status once its connection is available
  useEffect(() => {
    if (!prepared || cloudProvider) return;
    let disposed = false;
    void probeSpeechStatus(prepared)
      .then((value) => {
        if (!disposed) setStatus({ prepared, value });
      })
      .catch(() => {
        if (!disposed) setStatus({ prepared, value: null });
      });
    return () => {
      disposed = true;
    };
  }, [prepared, cloudProvider]);
  const currentStatus = !cloudProvider && status?.prepared === prepared ? status.value : null;
  const setupModelId = setup.model?.id;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- polls download progress while the setup dialog owns an active model download
  useEffect(() => {
    if (!setup.open || !setup.downloading || !prepared || !setupModelId) return;
    let disposed = false;
    let refreshing = false;
    const timer = window.setInterval(() => {
      if (refreshing) return;
      refreshing = true;
      void runEnvironmentSpeech(getEnvironmentSpeechModels(prepared))
        .then((result) => {
          if (disposed) return;
          const model = result.models.find((candidate) => candidate.id === setupModelId) ?? null;
          if (model)
            setSetup((current) => ({
              ...current,
              model: { ...model, recommended: current.model?.recommended ?? false },
            }));
        })
        .catch(() => undefined)
        .finally(() => {
          refreshing = false;
        });
    }, 1_000);
    return () => {
      disposed = true;
      window.clearInterval(timer);
    };
  }, [prepared, setup.downloading, setup.open, setupModelId]);

  const previousOwnerRef = useRef(input.ownerKey);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- abandons a recording that cannot outlive its editor when the draft's owner changes
  useEffect(() => {
    const previous = previousOwnerRef.current;
    if (previous === input.ownerKey && !input.disabled) return;
    previousOwnerRef.current = input.ownerKey;
    startRequestRef.current += 1;
    if (previous !== input.ownerKey) session?.ownerChanged(previous);
    else if (session?.ownerKey === input.ownerKey) session.cancel();
  }, [input.ownerKey, input.disabled, session]);

  const submitAfterDictation = useStableCallback((submit: (text: string) => void) => {
    if (latestRef.current.input.disabled || state.phase === "preparing") return;
    if (!session || !voiceInputBlocksSubmission(state)) {
      submit(latestRef.current.input.readDraft().text);
      return;
    }
    session.queueSubmission(latestRef.current.input.ownerKey, submit);
  });

  const createTarget = useStableCallback((): VoiceInputTarget => {
    const owner = latestRef.current.input.ownerKey;
    const readContext = () => {
      const current = latestRef.current;
      return {
        environmentId: current.input.environmentId,
        projectName: current.input.projectName ?? null,
        projectWords: current.projectWords,
        clientSettings: current.clientSettings,
        cleanup: current.input.cleanup !== false,
        cleanupPrepared: current.cleanupPrepared,
        assemblyAi: current.input.assemblyAi,
        provider: current.provider,
        connection: current.connection,
      };
    };
    // Once this editor shows another draft, its environment and cleanup must not see this one.
    const startContext = readContext();
    const persistent = latestRef.current.input.persistentDraft ?? null;
    // While this editor shows the owner, the live editor is the draft; otherwise the stored one.
    const live = () => mountedRef.current && latestRef.current.input.ownerKey === owner;
    return {
      ownerKey: owner,
      label: latestRef.current.input.label ?? null,
      persistent: persistent !== null,
      open: persistent?.open ?? null,
      readDraft: () => {
        if (live()) return latestRef.current.input.readDraft();
        const text = persistent?.readStoredText();
        return text == null ? null : { text, selection: { start: text.length, end: text.length } };
      },
      commitDraft: (text, selection) => {
        if (!live()) {
          persistent?.commitStoredText(text);
          return;
        }
        if (latestRef.current.input.disabled) return;
        latestRef.current.input.commitDraft(text, selection);
      },
      attachRecording: async (recording) =>
        (await (live()
          ? latestRef.current.input.chat?.attachRecording?.(recording)
          : persistent?.attachStoredRecording?.(recording))) ?? false,
      readContext: () => (live() ? readContext() : startContext),
    };
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a remounted editor takes over its draft's running recording so a queued Send still sees the transcript
  useEffect(() => {
    if (session?.ownerKey === input.ownerKey && voiceInputBlocksSubmission(session.state))
      session.adopt(createTarget());
  }, [session, input.ownerKey, createTarget]);
  const loadSetupCatalog = useStableCallback(
    async (
      connection: PreparedConnection,
      selectedModelId: string,
      benchmarkTier: SpeechBenchmarkTier,
      request: number,
    ) => {
      setSetup({ ...INITIAL_SETUP, open: true });
      const catalog = await runEnvironmentSpeech(
        getEnvironmentSpeechModels(connection, true),
      ).catch(() => null);
      if (request !== startRequestRef.current) return;
      const choice = chooseSetupSpeechModel(catalog?.models ?? [], {
        selectedModelId,
        intent: latestRef.current.clientSettings.speechLanguage,
        preferred: preferredSpeechLanguages(),
        benchmarkTier,
      });
      setSetup((current) => ({
        ...current,
        model: choice ? { ...choice.model, recommended: choice.recommended } : null,
        language: choice?.language ?? null,
        catalogFailed: catalog === null,
        error: choice
          ? null
          : catalog
            ? m(
                msg(
                  "No model matches your language. Choose a model or change the language in Voice settings.",
                ),
              )
            : m(msg("Could not load transcription models. Check the connection and try again.")),
      }));
    },
  );

  const start = useStableCallback(async () => {
    if (latestRef.current.input.disabled || (setup.open && setup.downloading)) return;
    if (!grantId) {
      if (destination.offerFirstRunSetup && latestRef.current.input.offerSetup !== false)
        await navigate({
          to: "/settings/better-t3",
          search: { category: "voice" },
          hash: "voice-transcription-destination",
        });
      return;
    }
    if (destination.providerVoice && route === null) {
      toastManager.add({
        type: "info",
        title: voiceProvider
          ? m(
              msg`${{ provider: voiceProvider.displayName ?? voiceProvider.driver }} has no voice input for this model`,
            )
          : m(msg("Select a provider first")),
        description: destination.providerVoice.assemblyAiFallback
          ? m(msg("Add an AssemblyAI key so the fallback can step in, or choose another model."))
          : m(msg("Turn on the AssemblyAI fallback, or choose another model.")),
        actionProps: {
          children: m(msg("Voice settings")),
          onClick: () =>
            void navigate({
              to: "/settings/better-t3",
              search: { environment: latestRef.current.input.environmentId },
              hash: "voice.assemblyAiFallback",
              hashScrollIntoView: false,
            }),
        },
      });
      return;
    }
    if (!session || voiceInputBlocksSubmission(session.state)) return;
    const request = ++startRequestRef.current;
    const owner = latestRef.current.input.ownerKey;
    if (assemblyAi || provider || onDevice) {
      await session.start(createTarget());
      return;
    }
    if (!prepared) return;
    if (cloudProvider) {
      await session.start(createTarget());
      return;
    }
    setSetup(INITIAL_SETUP);
    const stillCurrent = () =>
      request === startRequestRef.current &&
      latestRef.current.session === session &&
      latestRef.current.input.ownerKey === owner &&
      !latestRef.current.input.disabled;
    const handleStatus = async (latestStatus: EnvironmentSpeechStatus) => {
      if (!stillCurrent()) return;
      setStatus({ prepared, value: latestStatus });
      if (!latestStatus.supported) {
        session.cancel();
        toastManager.add({
          type: "error",
          title: m(msg("Voice input is not available")),
          description: latestStatus.reason,
        });
      } else if (latestStatus.state === "missing-model") {
        session.cancel();
        await loadSetupCatalog(prepared, latestStatus.modelId, latestStatus.benchmarkTier, request);
      }
    };

    if (currentStatus?.supported && currentStatus.state === "missing-model") {
      // Setup must remain usable without opening the microphone.
      const latestStatus = await probeSpeechStatus(prepared, true).catch((error: unknown) => {
        if (stillCurrent()) {
          toastManager.add({
            type: "error",
            title: m(msg("Could not start voice input")),
            description: error instanceof Error ? error.message : String(error),
          });
        }
        return null;
      });
      if (!stillCurrent() || !latestStatus) return;
      await handleStatus(latestStatus);
      if (!latestStatus.supported || latestStatus.state === "missing-model" || !stillCurrent())
        return;
    }

    await session.start(createTarget(), (latestStatus) => void handleStatus(latestStatus));
  });

  const downloadSetupModel = useStableCallback(async () => {
    if (!prepared || !currentStatus?.supported || !setupModelId || setup.downloading) return;
    const modelId = setupModelId;
    const request = ++startRequestRef.current;
    setSetup((current) => ({ ...current, downloading: true, error: null }));
    try {
      const downloaded = await runEnvironmentSpeech(
        downloadEnvironmentSpeechModel(prepared, modelId),
      );
      if (request !== startRequestRef.current) return;
      const outcome = getSpeechModelDownloadOutcome(downloaded, modelId);
      if (outcome === "needs-selection") {
        try {
          await runEnvironmentSpeech(selectEnvironmentSpeechModel(prepared, modelId));
        } catch {
          if (request !== startRequestRef.current) return;
          setSetup((current) => ({
            ...current,
            downloading: false,
            error: m(
              msg("The model downloaded, but this environment could not select it. Try again."),
            ),
          }));
          return;
        }
      }
      if (request !== startRequestRef.current) return;
      const next = await probeSpeechStatus(prepared, true);
      if (request !== startRequestRef.current) return;
      setStatus({ prepared, value: next });
      const ready =
        outcome !== "incomplete" &&
        next.supported &&
        next.modelId === modelId &&
        next.state !== "missing-model";
      setSetup((current) => ({
        ...current,
        downloading: false,
        step: ready ? 1 : current.step,
        error: ready ? null : m(msg("The model is not ready. Try downloading it again.")),
      }));
    } catch {
      if (request !== startRequestRef.current) return;
      setSetup((current) => ({
        ...current,
        downloading: false,
        error: m(
          msg("Could not download the model. Check this environment's connection and try again."),
        ),
      }));
    }
  });

  const cancelSetupDownload = useStableCallback(async () => {
    if (!prepared || !setupModelId) return;
    startRequestRef.current += 1;
    setSetup((current) => ({ ...current, open: false, downloading: false }));
    try {
      await runEnvironmentSpeech(cancelEnvironmentSpeechModelDownload(prepared, setupModelId));
    } catch (error) {
      setSetup((current) => ({
        ...current,
        error: error instanceof Error ? error.message : String(error),
      }));
    }
  });

  // Live transcription skips the optional cleanup model, which costs a round trip.
  const readVoiceModeOptions = useStableCallback((): SpeechTranscriptionOptions => {
    const { clientSettings: settings, projectWords: words, input: current } = latestRef.current;
    const { speechCustomWords, speechHints } = resolveSpeechVocabulary({
      personal: settings.speechCustomWords,
      project: words,
      hints: [current.projectName ?? ""],
    });
    return {
      speechLanguage: settings.speechLanguage,
      speechTranslateToEnglish: settings.speechTranslateToEnglish,
      speechCustomWords,
      ...(speechHints.length > 0 ? { speechHints } : {}),
      speechRemoveFillerWords: settings.speechRemoveFillerWords,
      speechSilenceFiltering: settings.speechSilenceFiltering,
    };
  });
  const voiceModeRoute = ((): VoiceModeRoute => {
    const liveRoute = providerRoute("live");
    if (destination.providerVoice && liveRoute !== "assembly-ai") {
      if (!voiceProvider || !liveRoute)
        return { kind: "unavailable", reason: gt`This chat’s provider has no voice input.` };
      if (!originatingConnection || !canOperateDraft || !grantId)
        return {
          kind: "unavailable",
          reason: gt`The transcription destination is not available right now.`,
        };
      if (liveRoute === "audio-message" && input.chat?.model)
        return {
          kind: "audio-message",
          grantId,
          instanceId: voiceProvider.instanceId,
          model: input.chat.model,
        };
      return {
        kind: "provider",
        grantId,
        connection: originatingConnection,
        instanceId: voiceProvider.instanceId,
      };
    }
    if (assemblyAi && input.assemblyAi && grantId)
      return { kind: "assembly-ai", grantId, createToken: input.assemblyAi.createToken };
    if (!grantId)
      return { kind: "unavailable", reason: gt`Choose where audio goes in Voice settings first.` };
    if (onDevice) return { kind: "device", grantId };
    if (
      prepared &&
      (cloudProvider !== undefined ||
        (currentStatus?.supported === true && currentStatus.state !== "missing-model"))
    )
      return { kind: "environment", grantId, prepared, cloudProvider, cloudModel };
    return {
      kind: "unavailable",
      reason: gt`The transcription destination is not available right now.`,
    };
  })();

  // In a chat the button stays even without a voice route: starting explains what is missing.
  const providerReady =
    canOperateDraft &&
    originatingConnection !== null &&
    (route !== null || input.chat !== undefined);
  const destinationReady =
    assemblyAi ||
    (destination.providerVoice
      ? providerReady
      : grantId === null
        ? Boolean(destination.offerFirstRunSetup) && input.offerSetup !== false
        : onDevice ||
          (prepared !== null &&
            (cloudProvider !== undefined ||
              (status?.prepared === prepared && status.value?.supported !== false))));
  return {
    available:
      destinationReady &&
      !busyElsewhere &&
      typeof navigator !== "undefined" &&
      Boolean(navigator.mediaDevices?.getUserMedia) &&
      typeof AudioWorkletNode !== "undefined",
    status: currentStatus,
    transcriptionEnvironmentId: assemblyAi
      ? (assemblyAiEnvironmentId ?? null)
      : destination.environmentId,
    transcriptionEnvironmentLabel: assemblyAi ? ASSEMBLY_AI_LABEL : destination.label,
    setup: {
      ...setup,
      setOpen: (open: boolean) => setSetup((current) => ({ ...current, open })),
      retryCatalog:
        setup.open && setup.catalogFailed && prepared && currentStatus?.supported
          ? () =>
              loadSetupCatalog(
                prepared,
                currentStatus.modelId,
                currentStatus.benchmarkTier,
                ++startRequestRef.current,
              )
          : null,
      download: downloadSetupModel,
      cancelDownload: cancelSetupDownload,
      startRecording: async () => {
        setSetup((current) => ({ ...current, open: false }));
        await start();
      },
    },
    state,
    voiceMode: { route: voiceModeRoute, readOptions: readVoiceModeOptions },
    // The words stay on screen until the finished transcript takes their place.
    preview:
      activity.preview && state.phase !== "idle" && state.phase !== "error"
        ? (activity.preview.committed + activity.preview.tentative).trim() || null
        : null,
    level: activity.level,
    waveform: activity.waveform,
    recordingStartedAt: owns ? snapshot.recordingStartedAt : null,
    preparing: state.phase === "preparing",
    blocksSubmission: voiceInputBlocksSubmission(state),
    freezesEditor: voiceInputBlocksSubmission(state),
    start,
    submitAfterDictation,
    stop: useStableCallback(() => (owns && session ? session.stop() : Promise.resolve())),
    cancel: useStableCallback(() => {
      startRequestRef.current += 1;
      setSetup(INITIAL_SETUP);
      if (owns) session?.cancel();
    }),
    skipPostProcessing: useStableCallback(() => {
      if (owns) session?.skipPostProcessing();
    }),
  };
}
