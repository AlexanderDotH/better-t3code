import { msg } from "gt-react";

import { getClientSettings } from "../hooks/useSettings";
import { m } from "../betterT3/messages";
import { requestVoiceMicrophone } from "../lib/voiceMicrophone";
import { chooseRecordingMicrophone } from "./browserMicrophones";
import { assemblyAiMicrophoneOrder } from "./microphoneOrder";
import { requestMicrophone } from "./requestMicrophone";
import workletUrl from "./pcmWorklet.ts?worker&url";

export const VOICE_MODE_SAMPLE_RATE = 16_000;
/** 50 ms chunks, so a streaming destination hears speech as it happens. */
const CHUNK_SAMPLES = 800;

/**
 * Opens the microphone for as long as voice mode listens. Audio arrives as 16 kHz mono chunks;
 * which destination hears it is the caller's choice. Resolves with the function that releases it.
 */
export async function openVoiceModeCapture(input: {
  readonly assemblyAi: boolean;
  readonly signal: AbortSignal;
  readonly onPcm: (pcm: Float32Array) => void;
  readonly onLevel: (level: number) => void;
  readonly onError: (error: Error) => void;
}): Promise<() => void> {
  const { signal } = input;
  // The same microphone dictation would use for this destination.
  const stream = input.assemblyAi
    ? await requestVoiceMicrophone(
        navigator.mediaDevices,
        signal,
        assemblyAiMicrophoneOrder(getClientSettings()),
      )
    : await requestMicrophone(await chooseRecordingMicrophone(), signal);
  const context = new AudioContext();
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    node?.disconnect();
    node?.port.close();
    stream.getTracks().forEach((track) => track.stop());
    void context.close().catch(() => undefined);
    input.onLevel(0);
  };
  let node: AudioWorkletNode | undefined;
  try {
    signal.throwIfAborted();
    await context.audioWorklet.addModule(workletUrl);
    signal.throwIfAborted();
    node = new AudioWorkletNode(context, "t3-pcm-capture", {
      channelCount: 1,
      processorOptions: { continuous: true, chunkSamples: CHUNK_SAMPLES },
    });
    node.port.onmessage = ({ data }: MessageEvent<Float32Array | number | string>) => {
      if (released) return;
      if (typeof data === "number") input.onLevel(data);
      else if (data instanceof Float32Array) input.onPcm(data);
    };
    node.onprocessorerror = () => input.onError(new Error(m(msg("Microphone processing failed."))));
    for (const track of stream.getTracks())
      track.addEventListener(
        "ended",
        () => {
          if (!released) input.onError(new Error(m(msg("The microphone disconnected."))));
        },
        { once: true },
      );
    context.createMediaStreamSource(stream).connect(node);
    // The processor emits silence, keeping the graph active without microphone playback.
    node.connect(context.destination);
    await context.resume();
    signal.throwIfAborted();
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- AudioWorklet MessagePorts do not accept a target origin
    node.port.postMessage("start");
  } catch (error) {
    release();
    throw error;
  }
  signal.addEventListener("abort", release, { once: true });
  return release;
}
