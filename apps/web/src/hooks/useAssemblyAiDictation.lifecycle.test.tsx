import { useLayoutEffect } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { SpeechStreamingTranscriptResult } from "@t3tools/contracts";

import { DraftId, useComposerDraftStore } from "../composerDraftStore";
import type { StartAssemblyAiStreamingTranscriptionInput } from "../lib/assemblyAiStreamingTranscription";
import {
  composerDictationKey,
  keepDetachedComposerDictationSend,
  stopComposerDictation,
  useComposerDictationStore,
} from "../lib/composerDictation";
import { useAssemblyAiDictation } from "./useAssemblyAiDictation";

type HookInput = Parameters<typeof useAssemblyAiDictation>[0];
const CHAT_ONE = DraftId.make("chat-one");
const CHAT_TWO = DraftId.make("chat-two");
let renderer: ReactTestRenderer;
let dictation: ReturnType<typeof useAssemblyAiDictation>;
let transportInput: StartAssemblyAiStreamingTranscriptionInput;
const cancelTransport = vi.fn();
const stopTransport = vi.fn<() => Promise<SpeechStreamingTranscriptResult | void>>(
  async () => undefined,
);
const notice = vi.fn();
const submitted = vi.fn<(chat: DraftId, text: string, alternateModifier: boolean) => void>();
const startTransport: NonNullable<HookInput["startTransport"]> = async (input) => {
  transportInput = input;
  return { stop: stopTransport, cancel: cancelTransport };
};

const readDraft = (chat = CHAT_ONE) => {
  const draft = useComposerDraftStore.getState().getComposerDraft(chat);
  return { text: draft?.prompt ?? "", references: draft?.voiceFileReferences ?? [] };
};
const editDraft = (text: string, chat = CHAT_ONE) =>
  useComposerDraftStore.getState().setPrompt(chat, text);

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

function Composer(props: { chat?: DraftId; transform?: HookInput["transformTranscript"] }) {
  const chat = props.chat ?? CHAT_ONE;
  const draftText = useComposerDraftStore((store) => store.getComposerDraft(chat)?.prompt ?? "");
  const result = useAssemblyAiDictation({
    configured: true,
    target: chat,
    chat,
    draftText,
    readCursor: () => draftText.length,
    showsDraft: () => true,
    applyText: (text) => editDraft(text, chat),
    submit: (alternateModifier) => submitted(chat, readDraft(chat).text, alternateModifier),
    onNotice: notice,
    startTransport,
    transformTranscript: props.transform,
  });
  useLayoutEffect(() => {
    dictation = result;
  });
  return null;
}

async function show(props: Parameters<typeof Composer>[0] = {}) {
  await act(async () => {
    await renderer.update(<Composer {...props} />);
  });
}

async function renderComposer(props: Parameters<typeof Composer>[0] = {}) {
  await act(() => {
    renderer = create(<Composer {...props} />);
  });
  await act(async () => {
    await dictation.start();
  });
}

async function speak(text: string) {
  await act(async () => {
    await transportInput.onTranscript({ text });
  });
}

beforeEach(() => {
  editDraft("Existing requirement.\n", CHAT_ONE);
  editDraft("", CHAT_TWO);
  const events = new EventTarget();
  vi.stubGlobal("window", {
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
  });
});

afterEach(async () => {
  await act(async () => {
    if (dictation.state !== "idle") dictation.cancel();
    await renderer?.unmount();
  });
  useComposerDictationStore.setState({ views: {} });
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("voice dictation lifecycle", () => {
  it.each(["complete", "cancel"] as const)(
    "sends once when advanced processing ends with %s",
    async (action) => {
      const finished = deferred<SpeechStreamingTranscriptResult>();
      stopTransport.mockImplementationOnce(() => {
        transportInput.onProcessing?.();
        return finished.promise;
      });
      const transform = vi.fn<NonNullable<HookInput["transformTranscript"]>>(
        async (_transcript, processed) => processed!,
      );
      await renderComposer({ transform });
      await speak("Keep mount app.");
      await act(() => dictation.sendWhenDone(true));
      expect(dictation.state).toBe("interpreting");
      expect(dictation.sendQueued).toBe(true);
      await act(() => dictation.sendWhenDone(true));
      expect(submitted).not.toHaveBeenCalled();
      if (action === "cancel") await act(() => dictation.cancel());
      const processed = { text: "Keep mountApp.", references: [] };
      await act(async () => {
        finished.resolve({ transcript: "Keep mount app.", processed });
        await finished.promise;
      });
      expect(dictation.state).toBe("idle");
      if (action === "complete") {
        expect(transform).toHaveBeenCalledExactlyOnceWith("Keep mount app.", processed);
        expect(submitted).toHaveBeenCalledExactlyOnceWith(
          CHAT_ONE,
          "Existing requirement.\nKeep mountApp.",
          true,
        );
      } else {
        expect(transform).not.toHaveBeenCalled();
        expect(submitted).not.toHaveBeenCalled();
        expect(readDraft().text).toBe("Existing requirement.\n");
        expect(cancelTransport).toHaveBeenCalled();
      }
    },
  );

  it.each(["recording", "processing"] as const)(
    "finishes in its own chat after a switch while %s",
    async (phase) => {
      const processing = deferred<string>();
      const transform = vi.fn(() => processing.promise);
      const otherTransform = vi.fn(async () => "wrong chat");
      await renderComposer({ transform });
      await speak("first part");
      if (phase === "processing") await act(() => void dictation.stop());
      await show({ chat: CHAT_TWO, transform: otherTransform });
      expect(dictation.state).toBe("idle");
      if (phase === "recording") {
        await speak("first part and second part");
        expect(readDraft().text).toBe("Existing requirement.\nfirst part and second part");
        await act(() => void stopComposerDictation(composerDictationKey(CHAT_ONE)));
      }
      await show({ transform: otherTransform });
      expect(dictation.state).toBe("stopping");
      await show({ chat: CHAT_TWO, transform: otherTransform });
      await act(async () => {
        processing.resolve("cleaned speech");
        await processing.promise;
      });
      expect(cancelTransport).not.toHaveBeenCalled();
      expect(otherTransform).not.toHaveBeenCalled();
      expect(readDraft().text).toBe("Existing requirement.\ncleaned speech");
      expect(readDraft(CHAT_TWO).text).toBe("");
      await show();
      expect(dictation.state).toBe("idle");
      expect(dictation.canRestoreOriginal).toBe(true);
    },
  );

  it("sends from its own chat when that was left before the text was final", async () => {
    const processing = deferred<string>();
    await renderComposer({ transform: () => processing.promise });
    await speak("original speech");
    await act(() => dictation.sendWhenDone(false));
    const sendDetached = vi.fn(() => readDraft().text);
    keepDetachedComposerDictationSend(composerDictationKey(CHAT_ONE), sendDetached);
    await show({ chat: CHAT_TWO });
    await act(async () => {
      processing.resolve("cleaned speech");
      await processing.promise;
    });
    expect(submitted).not.toHaveBeenCalled();
    expect(sendDetached).toHaveBeenCalledExactlyOnceWith(false);
    expect(sendDetached).toHaveReturnedWith("Existing requirement.\ncleaned speech");
  });

  it("finishes a recording left in another chat when a new one starts", async () => {
    await renderComposer({ transform: async () => "cleaned speech" });
    await speak("original speech");
    await show({ chat: CHAT_TWO });
    await act(async () => {
      await dictation.start();
    });
    expect(stopTransport).toHaveBeenCalledTimes(1);
    expect(readDraft().text).toBe("Existing requirement.\ncleaned speech");
    await speak("second recording");
    expect(dictation.state).toBe("recording");
    expect(readDraft(CHAT_TWO).text).toBe("second recording");
  });

  it("processes all speech segments once, retains requirements, and restores only the dictation", async () => {
    const transform = vi.fn(async () => ({
      text: "Change [index.ts](apps/web/index.ts), but do not rename the API.",
      references: [
        {
          label: "index.ts",
          previewPath: "apps/web/index.ts",
          candidates: [
            { path: "apps/web/index.ts", symbols: [] },
            { path: "apps/server/index.ts", symbols: [] },
          ],

          truncated: false,
        },
      ],
    }));
    await renderComposer({ transform });
    await speak("Rename the API.");
    expect(readDraft().text).toBe("Existing requirement.\nRename the API.");
    const original =
      "Rename the API. No, keep the API name. Change index ts. By the way, I need coffee.";
    await speak(original);
    await act(async () => {
      await dictation.stop();
    });
    expect(transform).toHaveBeenCalledExactlyOnceWith(original);
    expect(readDraft().text).toBe(
      "Existing requirement.\nChange [index.ts](apps/web/index.ts), but do not rename the API.",
    );
    expect(readDraft().references[0]?.candidates).toHaveLength(2);
    expect(dictation.canRestoreOriginal).toBe(true);
    await act(async () => {
      await dictation.restoreOriginal();
    });
    expect(readDraft().text).toBe(`Existing requirement.\n${original}`);
    expect(readDraft().references).toEqual([]);
    expect(dictation.canRestoreOriginal).toBe(false);
  });

  it.each(["manual edit", "cancel"])(
    "does not overwrite after %s while processing",
    async (interruption) => {
      const processing = deferred<string>();
      const transform = vi.fn(() => processing.promise);
      await renderComposer({ transform });
      await speak("original speech");
      await act(() => dictation.sendWhenDone(false));
      expect(dictation.state).toBe("stopping");
      if (interruption === "manual edit")
        await act(async () => {
          await editDraft("My manually edited draft");
        });
      else
        await act(async () => {
          await dictation.cancel();
        });
      const preserved = readDraft().text;
      await act(async () => {
        processing.resolve("obsolete cleaned text");
        await processing.promise;
      });
      expect(readDraft().text).toBe(preserved);
      expect(submitted).not.toHaveBeenCalled();
      expect(dictation.state).toBe("idle");
      expect(dictation.canRestoreOriginal).toBe(false);
    },
  );

  it("an old finalizer cannot stop a new recording", async () => {
    const processing = deferred<string>();
    await renderComposer({ transform: () => processing.promise });
    await speak("first recording");
    let stopping: Promise<void>;
    await act(() => {
      stopping = dictation.stop();
    });
    await act(async () => {
      await dictation.cancel();
    });
    await act(async () => {
      await dictation.start();
    });
    await speak("second recording");
    await act(async () => {
      processing.resolve("old output");
      await stopping!;
    });
    expect(dictation.state).toBe("recording");
    expect(readDraft().text).toBe("Existing requirement.\nsecond recording");
  });

  it("retains original speech and explains a processing timeout", async () => {
    vi.useFakeTimers();
    await renderComposer({ transform: () => new Promise(() => {}) });
    await speak("Do not delete the tests.");
    await act(() => dictation.sendWhenDone(false));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(65_000);
    });
    expect(readDraft().text).toBe("Existing requirement.\nDo not delete the tests.");
    expect(submitted).toHaveBeenCalledExactlyOnceWith(
      CHAT_ONE,
      "Existing requirement.\nDo not delete the tests.",
      false,
    );
    expect(dictation.active).toBe(false);
    expect(notice.mock.lastCall?.[0].error.message).toContain("timed out");
  });

  it("manual edits while recording preserve the draft and stop late transcript writes", async () => {
    await renderComposer();
    await speak("original speech");
    await act(async () => {
      await editDraft("Edited by hand");
    });
    await speak("late transcript");
    expect(readDraft().text).toBe("Edited by hand");
    expect(dictation.active).toBe(false);
    expect(cancelTransport).toHaveBeenCalled();
  });

  it("does not restore over edits made after processing", async () => {
    await renderComposer({ transform: async () => "cleaned speech" });
    await speak("original speech");
    await act(async () => {
      await dictation.stop();
    });
    await act(async () => {
      await editDraft("Edited after cleanup");
    });
    await act(async () => {
      await dictation.restoreOriginal();
    });
    expect(readDraft().text).toBe("Edited after cleanup");
    expect(dictation.canRestoreOriginal).toBe(false);
  });
});
