import { describe, expect, it, vi } from "vite-plus/test";
import { SpeechStreamingSessionId, type SpeechStreamingAudioInput } from "@t3tools/contracts";

import { createNativeServerSpeechSession } from "./native-server-speech-transport";

describe("native server speech transport", () => {
  it("streams PCM through Better T3 Code and applies returned transcript updates", async () => {
    const onTranscript = vi.fn();
    const pushAudio = vi.fn(async () => ({ transcript: "hello from server" }));
    const processed = { text: "Hello from the server.", references: [] };
    const session = createNativeServerSpeechSession({
      startSession: async () => ({ sessionId: SpeechStreamingSessionId.make("session-1") }),
      pushAudio,
      finishSession: async () => ({ transcript: "hello from server", processed }),
      cancelSession: async () => undefined,
      onTranscript,
      onAudioLevel: vi.fn(),
      onError: vi.fn(),
    });

    await session.connect();
    session.pushAudio({
      data: new Uint8Array(1_600).buffer,
      sampleRate: 16_000,
      channels: 1,
      timestamp: 0,
    });
    await expect(session.stop()).resolves.toMatchObject({ processed });

    expect(pushAudio).toHaveBeenCalledWith({
      sessionId: "session-1",
      audio: expect.any(Uint8Array),
    });
    expect(onTranscript).toHaveBeenCalledWith("hello from server");
  });

  it("sends the last microphone samples to the server before finishing", async () => {
    const audio = new Int16Array(900);
    audio.fill(-16_384);
    const pushAudio = vi.fn(async (_input: SpeechStreamingAudioInput) => ({
      transcript: "complete dictation",
    }));
    const finishSession = vi.fn(async () => ({ transcript: "complete dictation" }));
    const session = createNativeServerSpeechSession({
      startSession: async () => ({ sessionId: SpeechStreamingSessionId.make("session-1") }),
      pushAudio,
      finishSession,
      cancelSession: async () => undefined,
      onTranscript: vi.fn(),
      onAudioLevel: vi.fn(),
      onError: vi.fn(),
    });
    await session.connect();
    session.pushAudio({
      data: audio.buffer,
      sampleRate: 16_000,
      channels: 1,
      timestamp: 0,
    });
    await session.stop();
    expect(pushAudio).toHaveBeenCalledOnce();
    const [sent] = pushAudio.mock.calls[0]!;
    const samples = new DataView(sent.audio.buffer, sent.audio.byteOffset, sent.audio.byteLength);
    expect(samples.byteLength).toBe(3_200);
    expect(samples.getInt16(1_798, true)).toBe(-16_384);
    expect(samples.getInt16(1_800, true)).toBe(0);
    expect(pushAudio.mock.invocationCallOrder[0]).toBeLessThan(
      finishSession.mock.invocationCallOrder[0]!,
    );
  });

  it("can cancel while the server is interpreting the finished recording", async () => {
    const pending = Promise.withResolvers<{ transcript: string }>();
    const finishing = Promise.withResolvers<void>();
    const cancelSession = vi.fn(async () => undefined);
    const onTranscript = vi.fn();
    const session = createNativeServerSpeechSession({
      startSession: async () => ({ sessionId: SpeechStreamingSessionId.make("session-1") }),
      pushAudio: async () => ({ transcript: "" }),
      finishSession: () => {
        finishing.resolve();
        return pending.promise;
      },
      cancelSession,
      onTranscript,
      onAudioLevel: vi.fn(),
      onError: vi.fn(),
    });
    await session.connect();
    const stopping = session.stop();
    await finishing.promise;
    session.cancel();
    pending.resolve({ transcript: "must not be applied" });
    await stopping;
    expect(cancelSession).toHaveBeenCalledWith({ sessionId: "session-1" });
    expect(onTranscript).not.toHaveBeenCalled();
  });

  it("cancels the server session without finishing it", async () => {
    const cancelSession = vi.fn(async () => undefined);
    const finishSession = vi.fn(async () => ({ transcript: "" }));
    const session = createNativeServerSpeechSession({
      startSession: async () => ({ sessionId: SpeechStreamingSessionId.make("session-1") }),
      pushAudio: async () => ({ transcript: "" }),
      finishSession,
      cancelSession,
      onTranscript: vi.fn(),
      onAudioLevel: vi.fn(),
      onError: vi.fn(),
    });

    await session.connect();
    session.cancel();
    await Promise.resolve();

    expect(cancelSession).toHaveBeenCalledWith({ sessionId: "session-1" });
    expect(finishSession).not.toHaveBeenCalled();
  });
});
