import { MicOffIcon, SquareIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { isMicroMotionActive } from "~/microMotion";
import { getVoiceModeLevel, subscribeVoiceModeLevel } from "~/speech/voiceModeSession";
import {
  blendVoiceOrbPalette,
  createVoiceOrbRenderer,
  voiceOrbCssFallback,
  voiceOrbFrameDue,
  voiceOrbFrameInterval,
  VOICE_ORB_LEVEL_THRESHOLD,
  voiceOrbPalette,
  type VoiceOrbVisual,
} from "./voiceOrbShader";

/** The sphere fills half of it; the rest is room for the glow, which may spill over neighbors. */
const CANVAS_SIZE_PX = 120;
const MAX_LEVEL_GROWTH = 0.24;
/** Flow seconds per second: a calm drift at rest that a loud voice speeds up fourfold. */
const REST_FLOW_RATE = 0.8;
const VOICE_FLOW_RATE = 2.4;

export function VoiceModeOrb(props: {
  visual: VoiceOrbVisual;
  label: string;
  /** Set while a reply runs: the orb becomes a button that interrupts it. */
  onActivate?: (() => void) | undefined;
}) {
  const scaleRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const visualRef = useRef(props.visual);
  const transitionAtRef = useRef(0);
  const shownPaletteRef = useRef(voiceOrbPalette(props.visual));
  const fromPaletteRef = useRef(voiceOrbPalette(props.visual));
  const kickRef = useRef<(() => void) | null>(null);
  const [fallback, setFallback] = useState(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- owns the WebGL context, the microphone level subscription and the frame loop
  useEffect(() => {
    const canvas = canvasRef.current;
    const scaleElement = scaleRef.current;
    if (!canvas || !scaleElement) return;
    const renderer = createVoiceOrbRenderer(canvas);
    if (!renderer) setFallback(true);
    renderer?.resize(CANVAS_SIZE_PX);
    let target = getVoiceModeLevel();
    let smoothed = target;
    let flowTime = 0;
    let lastFrameAt: number | null = null;
    let frame: number | null = null;

    const applyScale = () => {
      const quiet =
        visualRef.current === "muted" ||
        visualRef.current === "error" ||
        smoothed <= VOICE_ORB_LEVEL_THRESHOLD;
      scaleElement.style.setProperty(
        "--voice-orb-scale",
        String(1 + (quiet ? 0 : smoothed) * MAX_LEVEL_GROWTH),
      );
    };
    const draw = (now: number) => {
      // The cap keeps the currents from jumping after the page was hidden.
      if (lastFrameAt !== null)
        flowTime +=
          (Math.min(now - lastFrameAt, 100) / 1000) * (REST_FLOW_RATE + smoothed * VOICE_FLOW_RATE);
      lastFrameAt = now;
      const sinceTransitionMs = now - transitionAtRef.current;
      const palette = blendVoiceOrbPalette(
        fromPaletteRef.current,
        voiceOrbPalette(visualRef.current),
        sinceTransitionMs,
      );
      shownPaletteRef.current = palette;
      renderer?.draw({
        visual: visualRef.current,
        palette,
        time: flowTime,
        level: smoothed,
        sinceTransitionMs,
      });
    };
    const frameInterval = (sinceTransitionMs: number) =>
      voiceOrbFrameInterval({
        visual: visualRef.current,
        level: Math.max(smoothed, target),
        sinceTransitionMs,
        reducedMotion: !isMicroMotionActive(),
      });
    // Requested exception to "no continuously repainting animations": while voice mode is open the
    // currents keep flowing. The cost stays bounded: one 120 px canvas, 20 frames per second at
    // rest and 30 while speech is heard, none while muted, failed, hidden or with reduced motion.
    const tick = (now: number) => {
      frame = null;
      const interval = frameInterval(now - transitionAtRef.current);
      if (interval === null || voiceOrbFrameDue(now, lastFrameAt, interval)) {
        smoothed += (target - smoothed) * (interval === null ? 1 : 0.34);
        applyScale();
        draw(now);
      }
      if (interval === null) lastFrameAt = null;
      else frame = requestAnimationFrame(tick);
    };
    const kick = () => {
      if (frame === null) frame = requestAnimationFrame(tick);
    };
    kickRef.current = kick;
    transitionAtRef.current = performance.now();
    applyScale();
    kick();
    const stopLevel = subscribeVoiceModeLevel((level) => {
      target = level;
      if (frameInterval(Number.POSITIVE_INFINITY) !== null) {
        kick();
        return;
      }
      // Without motion the size alone follows the voice.
      smoothed += (target - smoothed) * 0.45;
      applyScale();
    });
    return () => {
      stopLevel();
      kickRef.current = null;
      if (frame !== null) cancelAnimationFrame(frame);
      renderer?.dispose();
    };
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a state change plays its transition and restarts a loop that stood still
  useEffect(() => {
    if (visualRef.current === props.visual) return;
    visualRef.current = props.visual;
    fromPaletteRef.current = shownPaletteRef.current;
    transitionAtRef.current = performance.now();
    kickRef.current?.();
  }, [props.visual]);

  return (
    <div className="relative size-16" data-voice-orb={props.visual}>
      <div
        ref={scaleRef}
        aria-hidden
        className="pointer-events-none absolute top-1/2 left-1/2 size-30 -translate-1/2 [scale:var(--voice-orb-scale,1)] transition-[scale] duration-100 ease-out"
      >
        <canvas ref={canvasRef} className={fallback ? "hidden" : "size-full"} />
        {fallback ? (
          <div
            data-voice-orb-fallback=""
            className="absolute inset-1/4 rounded-full transition-[background,box-shadow] duration-300 motion-reduce:transition-none"
            style={voiceOrbCssFallback(props.visual)}
          />
        ) : null}
        {props.visual === "muted" ? (
          <MicOffIcon className="absolute top-1/2 left-1/2 size-4 -translate-1/2 text-white/90 drop-shadow-sm" />
        ) : null}
      </div>
      {props.onActivate ? (
        <button
          type="button"
          aria-label={props.label}
          onClick={props.onActivate}
          className="group absolute inset-0.5 grid cursor-pointer place-items-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-white/90 focus-visible:ring-inset"
        >
          <SquareIcon
            aria-hidden
            className="size-3.5 fill-current text-white opacity-0 drop-shadow-sm transition-opacity duration-150 group-hover:opacity-95 group-focus-visible:opacity-95"
          />
        </button>
      ) : (
        <span role="img" aria-label={props.label} className="absolute inset-0" />
      )}
    </div>
  );
}
