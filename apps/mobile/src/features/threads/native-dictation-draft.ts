import type { SpeechProcessDictationResult } from "@t3tools/contracts";
import { translateVoiceDictationResult } from "@t3tools/shared/voiceFileContext";

const DICTATION_PROCESSING_TIMEOUT_MS = 65_000;

function withinProcessingDeadline<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const finish = (settle: () => void) => {
      clearTimeout(timeout);
      signal.removeEventListener("abort", cancel);
      settle();
    };
    const cancel = () => finish(() => reject(new Error("Voice processing was cancelled.")));
    const timeout = setTimeout(
      () =>
        finish(() =>
          reject(new Error("Voice processing timed out. The original dictation was kept.")),
        ),
      DICTATION_PROCESSING_TIMEOUT_MS,
    );
    signal.addEventListener("abort", cancel, { once: true });
    work.then(
      (value) => finish(() => resolve(value)),
      (error: unknown) => finish(() => reject(error)),
    );
    if (signal.aborted) cancel();
  });
}

export async function processNativeDictation(input: {
  readonly transcript: string;
  readonly signal: AbortSignal;
  readonly process?: (transcript: string) => Promise<SpeechProcessDictationResult>;
  readonly processed?: SpeechProcessDictationResult;
  readonly translate?: (text: string) => Promise<string>;
}): Promise<SpeechProcessDictationResult> {
  const original: SpeechProcessDictationResult = { text: input.transcript, references: [] };
  const lifetime = new AbortController();
  const cancel = () => lifetime.abort();
  input.signal.addEventListener("abort", cancel, { once: true });
  if (input.signal.aborted) lifetime.abort();
  const process = async (): Promise<SpeechProcessDictationResult> => {
    let result = input.processed ?? original;
    if (lifetime.signal.aborted) return result;
    if (input.process && !input.processed) result = await input.process(input.transcript);
    if (lifetime.signal.aborted || result.warning || !input.translate) return result;
    try {
      return await translateVoiceDictationResult(result, input.translate);
    } catch (error) {
      return {
        ...result,
        warning: error instanceof Error ? error.message : "Voice translation failed.",
      };
    }
  };
  try {
    return await withinProcessingDeadline(process(), lifetime.signal);
  } catch (error) {
    return {
      ...original,
      warning: error instanceof Error ? error.message : "Voice processing failed.",
    };
  } finally {
    input.signal.removeEventListener("abort", cancel);
    lifetime.abort();
  }
}
