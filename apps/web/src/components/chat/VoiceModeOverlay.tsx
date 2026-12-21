import { useGT } from "gt-react";
import { MicIcon, MicOffIcon, XIcon } from "lucide-react";

import { useEffect, useState, useSyncExternalStore } from "react";
import {
  getVoiceModeSnapshot,
  setVoiceModeMuted,
  subscribeVoiceMode,
  stopVoiceMode,
  useVoiceModeSnapshot,
  type VoiceModePhase,
} from "~/speech/voiceModeSession";
import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { VoiceModeOrb } from "./VoiceModeOrb";
import { resolveVoiceOrbVisual } from "./voiceOrbShader";

const PREVIEW_MAX_CHARS = 240;
const EXIT_MS = 200;

type ShownPhase = Exclude<VoiceModePhase, "off" | "paused">;

function voiceModeOverlayPhase(
  snapshot: { readonly phase: VoiceModePhase; readonly ownerKey: string | null },
  threadKey: string | null,
): ShownPhase | null {
  if (threadKey === null || snapshot.ownerKey !== threadKey) return null;
  return snapshot.phase === "off" || snapshot.phase === "paused" ? null : snapshot.phase;
}

const NO_HIDDEN_MESSAGES: ReadonlySet<string> = new Set();

/** Spoken messages of this chat's running voice mode; empty for any other chat. */
export function useVoiceModeHiddenMessageIds(threadKey: string | null): ReadonlySet<string> {
  const read = () => {
    const snapshot = getVoiceModeSnapshot();
    return threadKey !== null &&
      snapshot.ownerKey === threadKey &&
      snapshot.spokenMessageIds.size > 0
      ? snapshot.spokenMessageIds
      : NO_HIDDEN_MESSAGES;
  };
  return useSyncExternalStore(subscribeVoiceMode, read, read);
}

export function useVoiceModeShownIn(threadKey: string | null): boolean {
  const read = () => voiceModeOverlayPhase(getVoiceModeSnapshot(), threadKey) !== null;
  return useSyncExternalStore(subscribeVoiceMode, read, read);
}

/**
 * Orb, live sentence and controls while voice mode runs in this chat. It heads the composer stack,
 * in flow, so notices, the floating bubble and the composer keep their places below it and the
 * timeline's bottom inset grows by its height.
 */
export function VoiceModeOverlay(props: {
  threadKey: string | null;
  agentWorking: boolean;
  onInterrupt?: (() => void) | undefined;
}) {
  const gt = useGT();
  const snapshot = useVoiceModeSnapshot();
  const livePhase = voiceModeOverlayPhase(snapshot, props.threadKey);
  const [last, setLast] = useState({ phase: livePhase, threadKey: props.threadKey });
  const [leaving, setLeaving] = useState<ShownPhase | null>(null);
  if (last.phase !== livePhase || last.threadKey !== props.threadKey) {
    setLast({ phase: livePhase, threadKey: props.threadKey });
    setLeaving(livePhase === null && last.threadKey === props.threadKey ? last.phase : null);
  }
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a timer unmounts the overlay after its exit transition
  useEffect(() => {
    if (leaving === null) return;
    const timer = window.setTimeout(() => setLeaving(null), EXIT_MS);
    return () => window.clearTimeout(timer);
  }, [leaving]);
  const phase = livePhase ?? leaving;
  if (phase === null) return null;
  const visual = resolveVoiceOrbVisual({ phase, agentWorking: props.agentWorking });
  const muted = phase === "muted";
  const failed = phase === "error";
  const heard = failed ? "" : snapshot.preview.trim().slice(-PREVIEW_MAX_CHARS);
  const sent = heard || failed || muted ? "" : snapshot.sent.trim().slice(-PREVIEW_MAX_CHARS);
  const hint = failed
    ? (snapshot.error ?? gt`Voice mode stopped working`)
    : visual === "starting"
      ? gt`Starting voice mode…`
      : visual === "muted"
        ? gt`Microphone muted`
        : visual === "sending"
          ? gt`Sending…`
          : visual === "working"
            ? gt`The agent is working. Keep talking any time.`
            : gt({ context: "voice mode status" })`Listening`;
  const orbLabel = props.onInterrupt
    ? gt`Interrupt the reply`
    : gt({
        context: "voice mode orb",
      })`Voice mode: ${{ status: (heard || sent || hint).slice(0, 80) }}`;
  const muteLabel = muted ? gt`Unmute microphone` : gt`Mute microphone`;
  const endLabel = failed ? gt`Close voice mode` : gt`End voice mode`;
  const orb = <VoiceModeOrb visual={visual} label={orbLabel} onActivate={props.onInterrupt} />;

  return (
    <div
      data-voice-mode-overlay={phase}
      data-leaving={livePhase === null || undefined}
      inert={livePhase === null}
      className="pointer-events-none relative z-30 mx-auto flex w-full max-w-md flex-col items-center gap-3 px-3 pt-2 pb-4 micro:transition-[opacity,translate,scale] micro:micro-duration-200 micro:ease-drawer micro:starting:translate-y-3 micro:starting:scale-90 micro:starting:opacity-0 micro:data-leaving:translate-y-2 micro:data-leaving:scale-95 micro:data-leaving:opacity-0 micro:data-leaving:micro-duration-150 micro:data-leaving:ease-in"
    >
      <div className="pointer-events-auto relative z-10">
        {props.onInterrupt ? (
          <SharedTooltipTrigger label={gt`Interrupt the reply`} render={<div />}>
            {orb}
          </SharedTooltipTrigger>
        ) : (
          orb
        )}
      </div>
      <div
        className={cn(
          "voice-mode-dock pointer-events-auto flex min-h-11 w-full items-center gap-2 px-2 py-1.5",
          failed ? "rounded-2xl" : "rounded-full",
        )}
      >
        <SharedTooltipTrigger
          label={muteLabel}
          render={
            <Button
              type="button"
              size="icon-sm-pill"
              variant="ghost-muted"
              aria-label={muteLabel}
              aria-pressed={muted}
              data-pressed={muted ? "" : undefined}
              disabled={failed || phase === "starting"}
              onClick={() => setVoiceModeMuted(!muted)}
            >
              {muted ? <MicOffIcon /> : <MicIcon />}
            </Button>
          }
        />
        {heard || sent ? (
          // What was said last stays in view: the line is pinned to its end and fades out at its
          // start. Once sent it dims and waits there for the agent's first words.
          <div className="flex min-w-0 flex-1 justify-center overflow-hidden pe-1 [mask-image:linear-gradient(to_right,transparent,black_1.5rem)]">
            <p
              data-voice-mode-line={heard ? "heard" : "sent"}
              className={cn(
                "flex max-w-full min-w-0 justify-end text-sm leading-5 whitespace-nowrap micro:transition-colors micro:micro-duration-200",
                heard ? "text-foreground" : "text-muted-foreground",
              )}
            >
              <span>{heard || sent}</span>
            </p>
          </div>
        ) : (
          <p
            aria-live="polite"
            className={cn(
              "min-w-0 flex-1 text-center text-sm leading-5",
              failed
                ? "line-clamp-3 px-1 text-destructive-foreground wrap-anywhere"
                : "truncate text-muted-foreground",
            )}
          >
            {hint}
          </p>
        )}
        <SharedTooltipTrigger
          label={endLabel}
          render={
            <Button
              type="button"
              size="icon-sm-pill"
              variant="ghost-muted"
              aria-label={endLabel}
              onClick={() => stopVoiceMode()}
            >
              <XIcon />
            </Button>
          }
        />
      </div>
    </div>
  );
}
