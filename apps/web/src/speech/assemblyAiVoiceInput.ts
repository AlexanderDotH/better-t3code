import {
  throwIfVoiceTranscriptionAborted,
  VoiceTranscriptionError,
  type VoiceInputErrorCode,
  type VoiceRecorder,
  type VoiceTranscriber,
} from "@t3tools/client-runtime/voice-input";
import type {
  SpeechProcessDictationResult,
  SpeechStreamingTranscriptResult,
  SpeechStreamText,
  VoiceFileReference,
} from "@t3tools/contracts";

import {
  startAssemblyAiStreamingTranscription,
  type AssemblyAiStreamingSession,
  type StartAssemblyAiStreamingTranscriptionInput,
} from "../lib/assemblyAiStreamingTranscription";

export interface AssemblyAiVoiceInput {
  readonly createToken: NonNullable<StartAssemblyAiStreamingTranscriptionInput["createToken"]>;
  readonly serverTransport?: StartAssemblyAiStreamingTranscriptionInput["serverTransport"];
  readonly transformTranscript: (
    raw: string,
    completed?: SpeechStreamingTranscriptResult,
  ) => Promise<SpeechProcessDictationResult>;
  readonly commitReferences: (references: ReadonlyArray<VoiceFileReference>) => void;
  readonly warn: (warning: string) => void;
}

export function createAssemblyAiVoiceInputPlatform({
  getInput,
  onLevel,
  onDurationLimit,
  onText,
  onError,
}: {
  readonly getInput: () => AssemblyAiVoiceInput | null;
  readonly onLevel: (level: number) => void;
  readonly onDurationLimit: () => void;
  readonly onText: (text: SpeechStreamText) => void;
  readonly onError: (message: string, code?: VoiceInputErrorCode) => void;
}) {
  let capture: AssemblyAiStreamingSession | null = null;
  let input: AssemblyAiVoiceInput | null = null;
  let finishing: Promise<SpeechStreamingTranscriptResult | void> | null = null;
  let completed: SpeechStreamingTranscriptResult | undefined;
  let processed: SpeechProcessDictationResult | undefined;
  let transcript = "";
  let duration: ReturnType<typeof setTimeout> | undefined;
  const clearDuration = () => clearTimeout(duration);

  const recorder: VoiceRecorder = {
    uri: null,
    async prepareToRecordAsync(signal) {
      input = getInput();
      if (!input) {
        throw new VoiceTranscriptionError({
          code: "unavailable",
          message: "AssemblyAI is not configured for this project.",
        });
      }
      transcript = "";
      finishing = null;
      completed = undefined;
      processed = undefined;
      capture = await startAssemblyAiStreamingTranscription({
        ...(signal ? { signal } : {}),
        createToken: input.createToken,
        ...(input.serverTransport ? { serverTransport: input.serverTransport } : {}),
        onAudioLevel: onLevel,
        onTranscript: ({ text }) => {
          transcript = text;
          onText({ committed: "", tentative: transcript });
        },
        onError: (error) => onError(error.message, "microphone-failed"),
      });
    },
    record({ forDuration }) {
      duration = setTimeout(onDurationLimit, forDuration * 1000);
    },
    async stop() {
      clearDuration();
      finishing = capture?.stop() ?? Promise.resolve();
      void finishing.catch(() => undefined);
    },
  };
  const transcriber: VoiceTranscriber = {
    async prepare() {
      return {
        locale: "auto",
        async transcribe() {
          return transcript;
        },
        streaming: {
          async finish({ signal }) {
            try {
              completed = (await finishing) || undefined;
              throwIfVoiceTranscriptionAborted(signal);
              return completed?.transcript || transcript;
            } finally {
              finishing = null;
              capture = null;
            }
          },
        },
      };
    },
  };
  return {
    recorder,
    transcriber,
    cancelRecording() {
      clearDuration();
      if (!finishing) {
        capture?.cancel();
        capture = null;
      }
    },
    deleteRecording() {},
    postProcess: (raw: string, { signal }: { readonly signal: AbortSignal }) => {
      if (!input) return null;
      return input.transformTranscript(raw, completed).then((result) => {
        throwIfVoiceTranscriptionAborted(signal);
        processed = result;
        return result.text;
      });
    },
    commitReferences() {
      if (!processed || !input) return;
      input.commitReferences(processed.references);
      if (processed.warning) input.warn(processed.warning);
      processed = undefined;
    },
  };
}
