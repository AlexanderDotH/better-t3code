import { useLayoutEffect } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";
import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import {
  DEFAULT_CLIENT_SETTINGS,
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  type EnvironmentSpeechModel,
  type ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  type SpeechCustomWords,
  type SpeechPostProcessingOptions,
  type SpeechTranscriptionOptions,
} from "@t3tools/contracts";

import { act, render, stubGlobal } from "../../test/render";
import { GlobalVoiceInputIndicator } from "../components/chat/GlobalVoiceInputIndicator";
import { VoiceInputSetup } from "../components/chat/VoiceInputSetup";
import type { createBrowserVoiceInputPlatform } from "./browserVoiceInput";
import { createVoiceModeTranscriber } from "./voiceModeTranscribers";
import { useEnvironmentSpeechInput } from "./useEnvironmentSpeechInput";
import { toastManager } from "../components/ui/toast";
import type { AssemblyAiVoiceInput } from "./assemblyAiVoiceInput";
import { startAssemblyAiStreamingTranscription } from "../lib/assemblyAiStreamingTranscription";
import {
  chooseAudioDestination,
  chooseTranscriptCleanup,
  bindAudioGrant,
  pendingCloudAudioChoice,
} from "./voiceConsent";
import { writeBrowserClientSettings } from "../clientPersistenceStorage";

const mocks = vi.hoisted(() => ({
  voice: undefined as unknown as ReturnType<typeof useEnvironmentSpeechInput>,
  settings: {} as Record<string, unknown>,
  connected: new Set<string>(),
  voiceCapable: new Set<string>(),
  cloudVoiceCapable: new Set<string>(),
  canDictate: new Set<string>(),
  prepared: new Map<string, unknown>(),
  primaryEnvironmentId: "primary-env",
  statusRequests: [] as string[],
  statusUnavailable: false,
  statusTier: "accelerated" as "cpu" | "accelerated",
  modelState: "ready" as "ready" | "missing-model",
  statusModelId: "test-model",
  models: [] as EnvironmentSpeechModel[],
  catalogOffline: false,
  download: vi.fn<(modelId: string) => Promise<boolean | void>>(),
  selected: [] as string[],
  selectionFails: false,
  platforms: [] as string[],
  microphoneRequests: [] as string[],
  transcribeCalls: [] as string[],
  cleanupCalls: [] as string[],
  cleanupDraft: vi.fn(),
  cleanupOptions: [] as SpeechPostProcessingOptions[],
  recordingOptions: [] as SpeechTranscriptionOptions[],
  projectWords: {} as Record<string, SpeechCustomWords>,
  transcripts: [] as Array<string | Error>,
  committed: vi.fn(),
  draft: "",
  appleSpeech: false,
  storedDraft: "",
}));

vi.mock("../lib/assemblyAiStreamingTranscription", () => ({
  startAssemblyAiStreamingTranscription: vi.fn(),
}));
vi.mock("../components/sidebar/mainAppLocation", () => ({
  useCloseAppModal: () => () => Promise.resolve(),
}));
vi.mock("../state/session", () => ({
  useEnvironmentScope: (id: string) => mocks.canDictate.has(id),
  usePreparedConnection: (environmentId: string | null) => {
    if (!environmentId || !mocks.connected.has(environmentId)) return Option.none();
    let prepared = mocks.prepared.get(environmentId);
    if (!prepared) {
      prepared = { environmentId, label: environmentId };
      mocks.prepared.set(environmentId, prepared);
    }
    return Option.some(prepared);
  },
}));
vi.mock("../state/environments", () => ({
  usePrimaryEnvironmentId: () => mocks.primaryEnvironmentId,
  useEnvironment: (environmentId: string | null) =>
    environmentId && mocks.connected.has(environmentId)
      ? {
          environmentId,
          connection: { phase: "connected" },
          serverConfig: {
            environment: {
              capabilities: {
                voiceTranscription: mocks.voiceCapable.has(environmentId),
                cloudVoiceTranscription: mocks.cloudVoiceCapable.has(environmentId),
                environmentSettingsVersion: 1,
              },
            },
          },
        }
      : null,
}));
vi.mock("../state/server", () => ({
  providersIgnoringCheckedAtAtom: () => Atom.make([]),
}));
vi.mock("../hooks/useSettings", () => ({
  updateClientSettings: vi.fn(),
  getClientSettings: () => ({ ...DEFAULT_CLIENT_SETTINGS, ...mocks.settings }),
  isClientSettingsHydrated: () => true,
  useClientSettingsHydrated: () => true,
  useClientSettings: (selector?: (settings: Record<string, unknown>) => unknown) => {
    const settings = { ...DEFAULT_CLIENT_SETTINGS, ...mocks.settings };
    return selector ? selector(settings) : settings;
  },
  useEnvironmentSettings: (
    environmentId: string,
    selector?: (settings: Record<string, unknown>) => unknown,
  ) => {
    const settings = {
      ...DEFAULT_SERVER_SETTINGS,
      // The AssemblyAI recording guard reads these to keep a detached recording alive.
      betterT3Environment: {
        ...DEFAULT_SERVER_SETTINGS.betterT3Environment,
        flags: { ...DEFAULT_SERVER_SETTINGS.betterT3Environment.flags, "voice.assemblyAi": true },
      },
      speechTranscription: {
        ...DEFAULT_SERVER_SETTINGS.speechTranscription,
        assemblyAi: {
          ...DEFAULT_SERVER_SETTINGS.speechTranscription.assemblyAi,
          apiKey: { value: "", valueRedacted: true },
        },
      },
      projectSettingsOverrides: Object.fromEntries(
        Object.entries(environmentId === THREAD_ENV ? mocks.projectWords : {}).map(
          ([projectId, words]) => [projectId, { speechProjectCustomWords: words }],
        ),
      ),
    };
    return selector ? selector(settings) : settings;
  },
}));
vi.mock("./runEnvironmentSpeech", () => ({ runEnvironmentSpeech: Effect.runPromise }));
vi.mock("../components/ui/toast", () => ({ toastManager: { add: vi.fn() } }));
vi.mock("@t3tools/client-runtime/voice-input", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@t3tools/client-runtime/voice-input")>()),
  getEnvironmentSpeechStatus: (prepared: PreparedConnection) =>
    Effect.sync(() => {
      mocks.statusRequests.push(prepared.environmentId);
      if (mocks.statusUnavailable) throw new Error("Temporarily offline");
      return {
        supported: true,
        state: mocks.modelState,
        modelId: mocks.statusModelId,
        model: "Test",
        size: 1,
        supportsStreaming: false,
        supportsTranslation: false,
        acceleration: "auto",
        benchmarkTier: mocks.statusTier,
        modelUnloadTimeout: "min_15",
        gpuDevices: [],
      };
    }),
  downloadEnvironmentSpeechModel: (_prepared: PreparedConnection, modelId: string) =>
    Effect.promise(async () => {
      const cancelled = await mocks.download(modelId);
      return { models: mocks.models, cancelled: cancelled ?? false };
    }),
  selectEnvironmentSpeechModel: (_prepared: PreparedConnection, modelId: string) =>
    Effect.sync(() => {
      mocks.selected.push(modelId);
      if (mocks.selectionFails) throw new Error("selection failed");
      mocks.statusModelId = modelId;
      return { models: mocks.models };
    }),
  getEnvironmentSpeechModels: vi.fn((_prepared: PreparedConnection, includeBenchmarks = false) =>
    Effect.sync(() => {
      if (mocks.catalogOffline) throw new Error("Catalog offline");
      return {
        models: mocks.models.map(({ benchmark, ...model }) =>
          includeBenchmarks ? { ...model, ...(benchmark ? { benchmark } : {}) } : model,
        ),
      };
    }),
  ),
  transcribeProviderPcm: (prepared: PreparedConnection, instanceId: string) =>
    Effect.sync(() => {
      mocks.transcribeCalls.push(`${instanceId} via ${prepared.environmentId}`);
      return { text: "dictated" };
    }),
  postProcessEnvironmentTranscript: (
    prepared: PreparedConnection,
    transcript: string,
    draft: unknown,
    options: SpeechPostProcessingOptions,
  ) =>
    Effect.sync(() => {
      mocks.cleanupCalls.push(prepared.environmentId);
      mocks.cleanupDraft(draft);
      mocks.cleanupOptions.push(options);
      return { text: `Cleaned ${transcript}` };
    }),
}));
vi.mock("./appleSpeech", () => ({
  useAppleSpeechLocales: () => (mocks.appleSpeech ? ["en-US"] : []),
}));
vi.mock("./browserPcmCapture", () => ({
  createBrowserPcmCapture: (_input: unknown, prepare: () => Promise<unknown>) => ({
    recorder: {
      uri: "data:application/octet-stream;base64,AAAAAAAAAAA=",
      prepareToRecordAsync: async () => {},
      record() {},
      stop: async () => {},
    },
    transcriber: { prepare },
    cancelRecording() {},
    deleteRecording() {},
  }),
}));
vi.mock("./browserVoiceInput", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./browserVoiceInput")>()),
  createAppleSpeechVoiceInputPlatform: (
    input: Omit<Parameters<typeof createBrowserVoiceInputPlatform>[0], "prepared">,
  ) => mockPlatform("apple-speech", input),
  createBrowserVoiceInputPlatform: (input: Parameters<typeof createBrowserVoiceInputPlatform>[0]) =>
    mockPlatform(input.prepared.environmentId, input),
}));

function mockPlatform(
  environmentId: string,
  input: Omit<Parameters<typeof createBrowserVoiceInputPlatform>[0], "prepared">,
) {
  mocks.platforms.push(environmentId);
  return {
    recorder: {
      uri: `blob:${environmentId}`,
      prepareToRecordAsync: async () => {
        mocks.microphoneRequests.push(environmentId);
      },
      record() {},
      stop: async () => {},
    },
    transcriber: {
      prepare: async () => {
        mocks.recordingOptions.push(input.getTranscriptionOptions());
        return {
          locale: "en",
          transcribe: async () => {
            mocks.transcribeCalls.push(
              input.cloudProvider
                ? `${[input.cloudProvider, (input as { cloudModel?: string }).cloudModel].filter(Boolean).join(":")} via ${environmentId}`
                : environmentId,
            );
            const next = mocks.transcripts.shift() ?? "dictated";
            if (next instanceof Error) throw next;
            return next;
          },
        };
      },
    },
    cancelRecording() {},
    deleteRecording() {},
  };
}

const THREAD_ENV = "thread-env";

function setup(options: { readonly destination?: string | null } = {}) {
  vi.mocked(startAssemblyAiStreamingTranscription).mockReset();
  mocks.settings = {};
  setDestination(options.destination ?? null);
  if (!options.destination) localStorage.removeItem("t3code:voice-audio-grant:v1");
  chooseTranscriptCleanup(false);
  mocks.primaryEnvironmentId = "primary-env";
  mocks.connected = new Set(["primary-env", THREAD_ENV, "env-a", "env-b"]);
  mocks.voiceCapable = new Set(["primary-env", THREAD_ENV, "env-a", "env-b"]);
  mocks.cloudVoiceCapable.clear();
  mocks.canDictate = new Set(mocks.voiceCapable);
  mocks.prepared.clear();
  mocks.statusRequests = [];
  mocks.statusUnavailable = false;
  mocks.modelState = "ready";
  mocks.statusTier = "accelerated";
  mocks.statusModelId = "test-model";
  mocks.models = [];
  mocks.catalogOffline = false;
  mocks.download.mockReset();
  mocks.selected = [];
  mocks.selectionFails = false;
  mocks.platforms = [];
  mocks.microphoneRequests = [];
  mocks.transcribeCalls = [];
  mocks.cleanupCalls = [];
  mocks.cleanupDraft.mockClear();
  mocks.cleanupOptions = [];
  mocks.recordingOptions = [];
  mocks.projectWords = {};
  mocks.transcripts = [];
  mocks.committed.mockClear();
  mocks.draft = "";
  mocks.appleSpeech = false;
  mocks.storedDraft = "";
}

function setDestination(environmentId: string | null) {
  chooseAudioDestination(
    environmentId ? { kind: "environment", environmentId: environmentId as EnvironmentId } : null,
  );
}

function setChatProviderVoice(enabled: boolean, assemblyAiFallback = false) {
  mocks.settings = {
    betterT3Device: {
      ...DEFAULT_CLIENT_SETTINGS.betterT3Device,
      flags: { "voice.chatProvider": enabled, "voice.assemblyAiFallback": assemblyAiFallback },
    },
  };
}

function Probe(props: {
  readonly projectId?: string;
  readonly projectName?: string;
  readonly cleanup?: boolean;
  readonly showWizard?: boolean;
  readonly ownerKey?: string;
  readonly persistent?: boolean;
  readonly assemblyAi?: AssemblyAiVoiceInput | undefined;
  readonly chat?: Parameters<typeof useEnvironmentSpeechInput>[0]["chat"];
}) {
  const value = useEnvironmentSpeechInput({
    assemblyAi: props.assemblyAi,
    chat: props.chat,
    environmentId: THREAD_ENV as EnvironmentId,
    projectId: props.projectId as ProjectId | undefined,
    projectName: props.projectName,
    cleanup: props.cleanup,
    ownerKey: props.ownerKey ?? "draft",
    persistentDraft: props.persistent
      ? {
          readStoredText: () => mocks.storedDraft,
          commitStoredText: (text) => {
            mocks.storedDraft = text;
          },
          open: () => {},
        }
      : undefined,
    readDraft: () => ({
      text: mocks.draft,
      selection: { start: mocks.draft.length, end: mocks.draft.length },
    }),
    commitDraft: mocks.committed,
  });
  useLayoutEffect(() => {
    mocks.voice = value;
  });
  return props.showWizard ? (
    <VoiceInputSetup
      {...value.setup}
      environmentId={value.transcriptionEnvironmentId}
      status={value.status}
      onOpenChange={value.setup.setOpen}
      onRetryCatalog={value.setup.retryCatalog}
      onDownload={value.setup.download}
      onCancelDownload={value.setup.cancelDownload}
      onStartRecording={value.setup.startRecording}
    />
  ) : null;
}

function expectNoAudioSent() {
  expect(mocks.platforms).toEqual([]);
  expect(mocks.microphoneRequests).toEqual([]);
  expect(mocks.transcribeCalls).toEqual([]);
  expect(mocks.statusRequests).toEqual([]);
}

it.each([["nothing is configured", {}]])(
  "opens destination setup without sending audio when %s",
  async (_, legacy) => {
    setup();
    mocks.settings = { ...legacy, speechSilenceFiltering: true };
    await using screen = await render(<Probe />);
    // The composer mic and the dictation shortcut both gate on this.
    expect(mocks.voice.available).toBe(true);
    await act(() => mocks.voice.start());
    expect(screen.router?.state.location).toMatchObject({
      pathname: "/settings/better-t3",
      search: { category: "voice" },
      hash: "voice-transcription-destination",
    });
    expectNoAudioSent();
    expect(mocks.committed).not.toHaveBeenCalled();
    expect(mocks.voice.state.phase).toBe("idle");
    expect(mocks.voice.transcriptionEnvironmentId).toBeNull();
    expect(localStorage.getItem("t3code:voice-audio-grant:v1")).toBeNull();
  },
);

it.each([true])(
  "sends audio with silence filtering %s only to the chosen environment",
  async (speechSilenceFiltering) => {
    setup({ destination: "env-a" });
    mocks.settings = { speechSilenceFiltering };
    await using _screen = await render(<Probe />);
    expect(mocks.voice.transcriptionEnvironmentId).toBe("env-a");
    await act(() => mocks.voice.start());
    expect(mocks.voice.state.phase).toBe("recording");
    await act(() => mocks.voice.stop());
    expect(
      new Set([...mocks.platforms, ...mocks.microphoneRequests, ...mocks.transcribeCalls]),
    ).toEqual(new Set(["env-a"]));
    expect(mocks.statusRequests.every((id) => id === "env-a")).toBe(true);
    expect(mocks.recordingOptions[0]?.speechSilenceFiltering).toBe(speechSilenceFiltering);
    // Cleanup is a separate opt-in and stays off by default.
    expect(mocks.cleanupCalls).toEqual([]);
    expect(mocks.committed).toHaveBeenCalledExactlyOnceWith("dictated", expect.anything());
  },
);

it.each([
  ["is disconnected", () => mocks.connected.delete("env-a")],
  ["cannot operate", () => mocks.canDictate.delete("env-a")],
])(
  "does not fall back to another environment when the chosen one %s",
  async (_, breakDestination) => {
    setup({ destination: "env-a" });
    breakDestination();
    await using _screen = await render(<Probe />);
    await act(() => mocks.voice.start());
    expectNoAudioSent();
    expect(mocks.voice.available).toBe(false);
  },
);

it.each([["revoked", null]])(
  "abandons an in-progress recording when consent is %s",
  async (_, next) => {
    setup({ destination: "env-a" });
    await using screen = await render(<Probe />);
    await act(() => mocks.voice.start());
    expect(mocks.voice.state.phase).toBe("recording");
    setDestination(next);
    await screen.rerender(<Probe />);
    if (next === null) expect(mocks.voice.available).toBe(false);
    expect(mocks.voice.state.phase).toBe("idle");
    await act(() => mocks.voice.stop());
    expect(mocks.transcribeCalls).toEqual([]);
    expect(mocks.committed).not.toHaveBeenCalled();
  },
);

it.each([true])(
  "transcribes on this Mac with Apple Speech, never an environment, when available is %s",
  async (available) => {
    setup();
    mocks.appleSpeech = available;
    chooseAudioDestination({ kind: "device" });
    await using _screen = await render(<Probe />);
    expect(mocks.voice.transcriptionEnvironmentId).toBeNull();
    expect(mocks.voice.available).toBe(available);
    await act(() => mocks.voice.start());
    if (!available) {
      expectNoAudioSent();
      return;
    }
    await act(() => mocks.voice.stop());
    expect(new Set([...mocks.platforms, ...mocks.transcribeCalls])).toEqual(
      new Set(["apple-speech"]),
    );
    expect(mocks.statusRequests).toEqual([]);
    expect(mocks.committed).toHaveBeenCalledExactlyOnceWith("dictated", expect.anything());
  },
);

it.each([["a stored thread draft keeps recording into it", true, false]])(
  "when the editor switches owner mid-recording, %s",
  async (_name, persistent, onDevice) => {
    setup({ destination: "env-a" });
    if (onDevice) {
      mocks.appleSpeech = true;
      chooseAudioDestination({ kind: "device" });
    }
    mocks.storedDraft = "Earlier text";
    const view = (ownerKey: string) => (
      <>
        <Probe ownerKey={ownerKey} persistent={persistent} />
        <GlobalVoiceInputIndicator />
      </>
    );
    await using screen = await render(view("thread-a"));
    await act(() => mocks.voice.start());
    expect(mocks.voice.state.phase).toBe("recording");
    // The indicator stays away while the recording's own editor is on screen.
    expect(page.getByRole("button", { name: "Finish voice input" }).query()).toBeNull();

    await screen.rerender(view("thread-b"));
    // One microphone: thread-b cannot start its own recording while thread-a's runs.
    expect(mocks.voice.available).toBe(!persistent);
    if (!persistent) {
      await expect
        .element(page.getByRole("button", { name: "Finish voice input" }))
        .not.toBeInTheDocument();
      expect(mocks.transcribeCalls).toEqual([]);
      expect(mocks.storedDraft).toBe("Earlier text");
      return;
    }
    await page.getByRole("button", { name: "Finish voice input" }).click();

    await vi.waitFor(() => expect(mocks.storedDraft).toBe("Earlier text dictated"));
    expect(mocks.transcribeCalls).toEqual([onDevice ? "apple-speech" : "env-a"]);
    expect(mocks.committed).not.toHaveBeenCalled();
  },
);

function catalogModel(
  id: string,
  languages: readonly string[],
  recommended: boolean,
  errorPercent = 4,
): EnvironmentSpeechModel {
  return {
    id,
    name: id,
    description: "",
    size: 1,
    languages,
    accuracy: 0,
    speed: 0,
    recommended,
    benchmark: {
      accuracy: Object.fromEntries(
        languages.map((language) => [language, { grade: "A", errorPercent }]),
      ),
      secondsPer30s: { accelerated: 2, cpu: 3 },
    },
    supportsStreaming: false,
    supportsLanguageDetection: languages.length > 1,
    supportsTranslation: false,
    active: false,
    state: "downloadable",
  };
}

it.each([["the browser prefers German", ["de-DE"], undefined, "auto", "accelerated"]])(
  "offers and downloads a German-capable model when %s",
  async (_, languages, bridge, speechLanguage, tier) => {
    setup({ destination: "env-a" });
    mocks.settings = { speechLanguage };
    mocks.statusTier = tier as "cpu" | "accelerated";
    using _languages = vi.spyOn(navigator, "languages", "get").mockReturnValue(languages);
    using _bridge = stubGlobal("desktopBridge", bridge);
    const englishDefault = "handy-computer/parakeet-unified-en-0.6b-gguf";
    const german = "handy-computer/nemotron-3.5-asr-streaming-0.6b-gguf";
    mocks.modelState = "missing-model";
    mocks.statusModelId = englishDefault;
    mocks.models = [
      { ...catalogModel(englishDefault, ["en"], true), active: true },
      catalogModel("handy-computer/canary-180m-flash-gguf", ["en", "de", "es", "fr"], true),
      {
        ...catalogModel(german, ["en", "de", "fr"], false, 2),
        benchmark: {
          accuracy: { de: { grade: "A", errorPercent: 2 } },
          secondsPer30s: { cpu: 20, accelerated: 2 },
        },
      },
    ];
    mocks.download.mockResolvedValue(undefined);
    await using _screen = await render(<Probe />);
    await act(() => mocks.voice.start());
    expect(mocks.voice.setup.open).toBe(true);
    await act(() => mocks.voice.setup.download());
    const expected = tier === "cpu" ? "handy-computer/canary-180m-flash-gguf" : german;
    expect(mocks.download).toHaveBeenCalledExactlyOnceWith(expected);
    expect(mocks.voice.setup.model?.id).toBe(expected);
    expect(mocks.voice.setup.model?.recommended).toBe(true);
  },
);

it.each([
  [
    "selects the offered model once its download installed it",
    "installed",
    ["german"],
    null,
    false,
    "english",
  ],
] as const)("%s", async (_, landedState, selected, error, cancelled, initialModelId) => {
  setup({ destination: "env-a" });
  using _languages = vi.spyOn(navigator, "languages", "get").mockReturnValue(["de-DE"]);
  mocks.selectionFails = error !== null && !cancelled;
  mocks.modelState = "missing-model";
  mocks.statusModelId = initialModelId;
  mocks.models = [catalogModel("english", ["en"], true), catalogModel("german", ["de"], true)];
  mocks.download.mockImplementation(async () => {
    mocks.models = [
      { ...mocks.models[0]!, state: "installed", active: true },
      { ...mocks.models[1]!, state: landedState, active: false },
    ];
    mocks.statusModelId = "english";
    mocks.modelState = "ready";
    mocks.statusTier = "accelerated";
    return cancelled;
  });
  await using _screen = await render(<Probe />);
  await act(() => mocks.voice.start());
  expect(mocks.voice.setup.language).toBe("de");
  await act(() => mocks.voice.setup.download());
  expect(mocks.selected).toEqual(selected);
  expect(mocks.voice.setup.error).toBe(error);
  expect(mocks.voice.setup.downloading).toBe(false);
  expect(mocks.voice.setup.step).toBe(landedState === "installed" && !error ? 1 : 0);
});

it("revokes across windows even before the storage event and survives stale preference writes", async () => {
  setup({ destination: "env-a" });
  await using _screen = await render(<Probe />);
  await act(() => mocks.voice.start());
  expect(mocks.voice.state.phase).toBe("recording");
  const other = document.createElement("iframe");
  document.body.append(other);
  try {
    const storage = other.contentWindow!.localStorage;
    const key = "t3code:voice-audio-grant:v1";
    const grant = JSON.parse(storage.getItem(key)!) as { id: string };
    const canSend = bindAudioGrant(grant.id);
    expect(canSend()).toBe(true);
    const saved = pendingCloudAudioChoice({
      kind: "cloud",
      provider: "openai",
      environmentId: EnvironmentId.make("env-a"),
    });
    expect(canSend()).toBe(true);
    storage.removeItem(key);
    saved();
    expect(storage.getItem(key)).toBeNull();
    expect(canSend()).toBe(false);
    writeBrowserClientSettings({ ...DEFAULT_CLIENT_SETTINGS, wordWrap: false });
    await vi.waitFor(() => expect(mocks.voice.transcriptionEnvironmentId).toBeNull());
    expect(mocks.voice.state.phase).toBe("idle");
    await act(() => mocks.voice.stop());
    expect(mocks.transcribeCalls).toEqual([]);
    setDestination("env-a");
    expect(canSend()).toBe(false);
  } finally {
    other.remove();
  }
});

it("sends audio to OpenRouter only under a device grant naming the exact model", async () => {
  setup();
  mocks.cloudVoiceCapable.add("env-b");
  const key = "t3code:voice-audio-grant:v1";
  const destination = { kind: "cloud", environmentId: "env-b", provider: "openrouter" };
  window.localStorage.setItem(key, JSON.stringify({ id: "no-model", destination }));
  {
    await using _screen = await render(<Probe />);
    await act(() => mocks.voice.start());
    expectNoAudioSent();
  }
  const model = "acme/transcribe-1";
  window.localStorage.setItem(
    key,
    JSON.stringify({ id: "model", destination: { ...destination, model } }),
  );
  await using _screen = await render(<Probe />);
  await act(() => mocks.voice.start());
  await act(() => mocks.voice.stop());
  expect(mocks.transcribeCalls).toEqual([`openrouter:${model} via env-b`]);
  expect(mocks.statusRequests).toEqual([]);
});

it("cleans text on a cloud-only draft environment only while cleanup is separately enabled", async () => {
  setup({ destination: "env-a" });
  mocks.voiceCapable.delete(THREAD_ENV);
  mocks.cloudVoiceCapable.add(THREAD_ENV);
  chooseTranscriptCleanup(true);
  const nearby = "x".repeat(1_024);
  mocks.draft = "unrelated private paragraph " + nearby;
  await using screen = await render(<Probe />);
  await act(() => mocks.voice.start());
  await act(() => mocks.voice.stop());
  expect(mocks.transcribeCalls).toEqual(["env-a"]);
  expect(mocks.cleanupCalls).toEqual([THREAD_ENV]);
  expect(mocks.cleanupDraft).toHaveBeenCalledExactlyOnceWith({
    text: nearby,
    selection: { start: nearby.length, end: nearby.length },
  });
  expect(mocks.committed).toHaveBeenCalledExactlyOnceWith(
    mocks.draft + " Cleaned dictated",
    expect.anything(),
  );

  await act(() => mocks.voice.start());
  chooseTranscriptCleanup(false);
  await screen.rerender(<Probe />);
  await act(() => mocks.voice.stop());
  expect(mocks.cleanupCalls).toHaveLength(1);
});

it("delivers a queued submission for a persistent draft after switching owners", async () => {
  setup({ destination: "env-a" });
  const submit = vi.fn();
  await using screen = await render(<Probe ownerKey="thread-a" persistent />);
  await act(() => mocks.voice.start());
  expect(mocks.voice.state.phase).toBe("recording");
  await act(async () => {
    mocks.voice.submitAfterDictation(submit);
    await screen.rerender(<Probe ownerKey="thread-b" persistent />);
  });
  await vi.waitFor(() => expect(submit).toHaveBeenCalledExactlyOnceWith("dictated"));
  expect(mocks.storedDraft).toBe("dictated");
});

it("keeps an existing AssemblyAI recording on the captured draft while a queued send completes", async () => {
  setup();
  const submit = vi.fn();
  const commitReferences = vi.fn();
  const stop = vi.fn(async () => ({ transcript: "dictated" }));
  vi.mocked(startAssemblyAiStreamingTranscription).mockImplementation(async ({ onTranscript }) => {
    onTranscript({ text: "dictated" });
    return { stop, cancel: () => {} };
  });
  const assemblyAi: AssemblyAiVoiceInput = {
    createToken: async () => {
      throw new Error("The fake recorder must not request a token");
    },
    transformTranscript: async () => ({ text: "Cleaned dictated", references: [] }),
    commitReferences,
    warn: () => {},
  };
  await using screen = await render(
    <Probe ownerKey="thread-a" persistent assemblyAi={assemblyAi} />,
  );
  await act(() => mocks.voice.start());
  expect(mocks.voice.state.phase).toBe("recording");
  expect(mocks.voice.transcriptionEnvironmentLabel).toBe("AssemblyAI");
  expectNoAudioSent();
  await act(async () => {
    mocks.voice.submitAfterDictation(submit);
    await screen.rerender(<Probe ownerKey="thread-b" persistent assemblyAi={assemblyAi} />);
  });
  await vi.waitFor(() => expect(submit).toHaveBeenCalledExactlyOnceWith("Cleaned dictated"));
  expect(mocks.storedDraft).toBe("Cleaned dictated");
  expect(stop).toHaveBeenCalledOnce();
  expect(commitReferences).toHaveBeenCalledExactlyOnceWith([]);
  expect(vi.mocked(startAssemblyAiStreamingTranscription)).toHaveBeenCalledOnce();
});

it("routes to AssemblyAI whenever it is the chosen method, also after switching away and back", async () => {
  setup({ destination: THREAD_ENV });
  vi.mocked(startAssemblyAiStreamingTranscription).mockImplementation(async ({ onTranscript }) => {
    onTranscript({ text: "dictated" });
    return { stop: async () => ({ transcript: "dictated" }), cancel: () => {} };
  });
  const assemblyAi: AssemblyAiVoiceInput = {
    createToken: async () => {
      throw new Error("The fake recorder must not request a token");
    },
    transformTranscript: async (text) => ({ text, references: [] }),
    commitReferences: () => {},
    warn: () => {},
  };
  const chooseAssemblyAi = (environmentId: string) =>
    chooseAudioDestination({ kind: "assembly-ai", environmentId: environmentId as EnvironmentId });
  // The app always mounts the global indicator, which must not cancel a chosen AssemblyAI recording.
  const view = () => (
    <>
      <Probe assemblyAi={assemblyAi} />
      <GlobalVoiceInputIndicator />
    </>
  );
  await using screen = await render(view());
  expect(mocks.voice.transcriptionEnvironmentLabel).not.toBe("AssemblyAI");

  for (const round of [1, 2]) {
    chooseAssemblyAi(THREAD_ENV);
    await screen.rerender(view());
    expect(mocks.voice.transcriptionEnvironmentLabel).toBe("AssemblyAI");
    await act(() => mocks.voice.start());
    await screen.rerender(view());
    expect(mocks.voice.state.phase).toBe("recording");
    await act(() => mocks.voice.stop());
    await vi.waitFor(() => expect(mocks.committed).toHaveBeenCalledTimes(round));
    setDestination(THREAD_ENV);
    await screen.rerender(view());
    expect(mocks.voice.transcriptionEnvironmentLabel).not.toBe("AssemblyAI");
  }
  expect(vi.mocked(startAssemblyAiStreamingTranscription)).toHaveBeenCalledTimes(2);

  // Like any chosen destination, AssemblyAI chosen on another environment serves this draft too.
  chooseAssemblyAi("env-a");
  await screen.rerender(view());
  expect(mocks.voice.transcriptionEnvironmentId).toBe("env-a");
  await act(() => mocks.voice.start());
  await screen.rerender(view());
  expect(mocks.voice.state.phase).toBe("recording");
  expect(vi.mocked(startAssemblyAiStreamingTranscription)).toHaveBeenCalledTimes(3);
  expect([...mocks.microphoneRequests, ...mocks.transcribeCalls]).toEqual([]);
});

const chatWith = (
  instanceId: string,
  voiceInput: ServerProvider["voiceInput"],
  attachRecording: (recording: File) => Promise<boolean> = async () => true,
) => ({
  provider: {
    instanceId: ProviderInstanceId.make(instanceId),
    driver: ProviderDriverKind.make(instanceId),
    displayName: instanceId,
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-01-01T00:00:00.000Z",
    models: [
      {
        slug: "hears",
        name: "Hears",
        isCustom: false,
        capabilities: { inputModalities: ["text", "audio"] },
      },
    ],
    slashCommands: [],
    skills: [],
    ...(voiceInput ? { voiceInput } : {}),
  } satisfies ServerProvider,
  model: "hears",
  attachRecording,
});

it("sends a dictation to the chat's provider, and to none after switching to one without voice", async () => {
  setup({ destination: "env-a" });
  setChatProviderVoice(true);
  chooseTranscriptCleanup(true);
  // The app always mounts the global indicator, which holds on to a recording that failed.
  const view = (chat: ReturnType<typeof chatWith>) => (
    <>
      <Probe chat={chat} persistent />
      <GlobalVoiceInputIndicator />
    </>
  );
  const codex = view(chatWith("codex", { transcription: true }));
  await using screen = await render(codex);
  await act(() => mocks.voice.start());
  await act(() => mocks.voice.stop());
  expect(mocks.transcribeCalls).toEqual([`codex via ${THREAD_ENV}`]);
  expect(mocks.committed).toHaveBeenCalledExactlyOnceWith("dictated", { start: 8, end: 8 });
  expect(mocks.cleanupCalls).toEqual([]);

  await act(() => mocks.voice.start());
  await screen.rerender(view(chatWith("claude", undefined)));
  expect(mocks.voice.state.phase).toBe("recording");
  await act(() => mocks.voice.stop());
  expect(mocks.voice.state).toMatchObject({ phase: "error", errorAction: "retry" });
  expect(mocks.transcribeCalls).toHaveLength(1);

  await screen.rerender(codex);
  await act(() => mocks.voice.start());
  expect(mocks.committed).toHaveBeenCalledTimes(2);

  // Turning the switch off ends its consent, and the stored destination applies again.
  await act(() => mocks.voice.start());
  expect(mocks.voice.state.phase).toBe("recording");
  const sent = [...mocks.transcribeCalls];
  setChatProviderVoice(false);
  await screen.rerender(view(chatWith("codex", { transcription: true })));
  await act(() => mocks.voice.stop());
  expect(mocks.transcribeCalls).toEqual(sent);
  await act(() => mocks.voice.start());
  await act(() => mocks.voice.stop());
  expect(mocks.transcribeCalls).toEqual([...sent, "env-a"]);
});

it("adds the recording itself for a model that hears audio, before a queued send", async () => {
  setup();
  setChatProviderVoice(true);
  const attachRecording = vi.fn(async (_recording: File) => {
    mocks.draft = "[Voice recording]";
    return true;
  });
  const codex = chatWith("codex", { audioMessages: true, transcription: true }, attachRecording);
  await using _ = await render(<Probe chat={codex} />);
  const submit = vi.fn();
  await act(() => mocks.voice.start());
  await act(async () => mocks.voice.submitAfterDictation(submit));
  await vi.waitFor(() => expect(submit).toHaveBeenCalledExactlyOnceWith("[Voice recording]"));
  expect(attachRecording.mock.calls[0]?.[0]).toMatchObject({ type: "audio/wav", size: 48 });
  expect(mocks.transcribeCalls).toEqual([]);
  expect(mocks.committed).not.toHaveBeenCalled();

  const { route, readOptions } = mocks.voice.voiceMode;
  expect(route.kind).toBe("provider");
  if (route.kind !== "provider") return;
  const live = createVoiceModeTranscriber(route, {
    hasAudioConsent: bindAudioGrant(route.grantId),
    readOptions,
  });
  expect(live.kind).toBe("sentences");
  if (live.kind !== "sentences") return;
  expect(await live.transcribe(new Float32Array(2), new AbortController().signal)).toBe("dictated");
  expect(mocks.transcribeCalls).toEqual([`codex via ${THREAD_ENV}`]);
  expect(attachRecording).toHaveBeenCalledOnce();
});

it("asks AssemblyAI to stand in for a provider without voice only when allowed", async () => {
  setup();
  vi.mocked(toastManager.add).mockClear();
  const streaming = vi.mocked(startAssemblyAiStreamingTranscription);
  streaming.mockImplementation(async () => ({
    stop: async () => ({ transcript: "dictated" }),
    cancel: () => {},
  }));
  const assemblyAi: AssemblyAiVoiceInput = {
    createToken: async () => {
      throw new Error("The fake recorder must not request a token");
    },
    transformTranscript: async (text) => ({ text, references: [] }),
    commitReferences: () => {},
    warn: () => {},
  };
  const view = () => <Probe chat={chatWith("claude", undefined)} assemblyAi={assemblyAi} />;
  setChatProviderVoice(true);
  await using screen = await render(view());
  expect(mocks.voice.available).toBe(true);
  expect(mocks.voice.voiceMode.route.kind).toBe("unavailable");
  await act(() => mocks.voice.start());
  expect(mocks.voice.state.phase).toBe("idle");
  expect(streaming).not.toHaveBeenCalled();
  expect(toastManager.add).toHaveBeenCalledOnce();

  setChatProviderVoice(true, true);
  await screen.rerender(view());
  expect(mocks.voice.voiceMode.route.kind).toBe("assembly-ai");
  await act(() => mocks.voice.start());
  expect(mocks.voice.state.phase).toBe("recording");
  expect(streaming).toHaveBeenCalledOnce();
  expectNoAudioSent();
});
