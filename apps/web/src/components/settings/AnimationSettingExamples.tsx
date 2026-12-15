import {
  FirstMessageTransition,
  type AnimationCategory,
  type BetterT3FeatureControlStateV1,
  type BetterT3FeatureId,
} from "@t3tools/contracts";
import { formatShortDiffCount } from "@t3tools/client-runtime/diff-count";
import type { InterfaceTranslator } from "@t3tools/shared/interfaceLanguage";
import { useGT } from "gt-react";
import { ArrowUpIcon, CheckIcon, ChevronRightIcon, CopyIcon, FileIcon } from "lucide-react";
import {
  Fragment,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { useClientSettings, updateClientSettings } from "../../hooks/useSettings";
import { animationDuration } from "../../animationSpeed";
import { AnimationSpeedControl } from "./AnimationSpeedControl";
import { useStableCallback } from "../../hooks/useStableCallback";
import { useFormattingLocale } from "../../i18n/I18nProvider";
import { cn } from "../../lib/utils";
import {
  chatPresentationAnimation,
  type ChatPresentationMotionKind,
} from "../chat/chatPresentationMotion";
import {
  captureFirstMessage,
  flySentMessage,
  registerComposerEditor,
} from "../chat/sentMessageFlight";
import { StreamingLabelText } from "../chat/streamingMarkdown";
import "../chat/streamingMarkdown.css";
import { startPresentationAnimation } from "../chat/useChatPresentationMotion";
import { useStreamingTextMotion } from "../chat/useStreamingTextMotion";
import { useDraftHeroLayoutTransition } from "../chat/useDraftHeroLayoutTransition";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { RollingNumber } from "../RollingNumber";
import { SmoothScrollbar } from "../SmoothScrollbar";
import { DISCLOSURE_CHEVRON_MOTION_CLASS, IconSwap } from "../ui/icon-swap";

type Translate = InterfaceTranslator["message"];

interface ExampleProps {
  readonly disabled: boolean;
  readonly enabled: boolean;
  readonly label: string;
}

function prefersReducedMotion() {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
}

/** Pending steps of a played example; a new play or an unmount drops them. */
function useExampleTimers() {
  const timers = useRef(new Set<number>());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the steps of a played example stop when it unmounts
  useEffect(() => {
    const pending = timers.current;
    return () => {
      for (const timer of pending) window.clearTimeout(timer);
      pending.clear();
    };
  }, []);
  return {
    clear: () => {
      for (const timer of timers.current) window.clearTimeout(timer);
      timers.current.clear();
    },
    after: (delayMs: number, step: () => void) => {
      const timer = window.setTimeout(() => {
        timers.current.delete(timer);
        step();
      }, delayMs);
      timers.current.add(timer);
    },
  };
}

/** The shared shell: a mock surface that plays on click, with a caption that says what changes. */
function AnimationExampleFrame(
  props: ExampleProps & {
    readonly caption: string;
    readonly children: ReactNode;
    readonly example: AnimationCategory;
    readonly replayKey?: string;
    readonly onPlay: () => void;
  },
) {
  const gt = useGT();
  const play = useStableCallback(props.onPlay);
  const previousEnabledRef = useRef(props.enabled);
  const { enabled } = props;
  const speed = useClientSettings((settings) => settings.animationSpeeds[props.example]);
  const replayKey = `${props.replayKey ?? ""}:${speed}`;
  const previousKeyRef = useRef(replayKey);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Replay once after enabling or changing the style or speed.
  useEffect(() => {
    if (previousEnabledRef.current === enabled && previousKeyRef.current === replayKey) return;
    previousKeyRef.current = replayKey;
    previousEnabledRef.current = enabled;
    if (!enabled || props.disabled) return;
    // The root motion flags and the components that read them update after this effect.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(play);
    });
    return () => cancelAnimationFrame(frame);
  }, [enabled, play, props.disabled, replayKey]);
  const offCaption = gt`Switched off, the same change happens without animation.`;
  return (
    <div
      className="mx-auto mt-3 w-full max-w-md pb-3"
      data-animation-example={props.example === "scrollbar" ? "smooth-scrollbar" : props.example}
    >
      <AnimationSpeedControl
        category={props.example}
        disabled={props.disabled || !enabled}
        label={props.label}
        speed={speed}
      />
      <div className={cn("relative mx-auto mt-3 h-28 max-w-80", props.disabled && "opacity-50")}>
        <div
          aria-hidden="true"
          className="h-full overflow-hidden rounded-xl border border-border/70 bg-card shadow-xs"
          inert
        >
          {props.children}
        </div>
        <button
          aria-label={gt`Play the ${{ setting: props.label }} example`}
          className="absolute inset-0 cursor-pointer rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:cursor-not-allowed"
          disabled={props.disabled}
          onClick={play}
          type="button"
        />
      </div>
      <div className="mt-2 grid text-center text-xs leading-relaxed text-muted-foreground">
        {(
          [
            [true, props.caption],
            [false, offCaption],
          ] as const
        ).map(([on, caption]) => {
          const shown = on === props.enabled;
          return (
            <p
              aria-hidden={shown ? undefined : true}
              className={cn("col-start-1 row-start-1", !shown && "invisible")}
              key={String(on)}
            >
              {caption}
            </p>
          );
        })}
      </div>
    </div>
  );
}

function PlaceholderLine(props: { readonly className: string }) {
  return <span className={cn("block h-1.5 rounded-full bg-foreground/10", props.className)} />;
}

const DIFF_STEPS = [
  [12, 3],
  [1240, 47],
  [9, 21],
] as const;

function MicroAnimationsExample(props: ExampleProps) {
  const gt = useGT();
  const [step, setStep] = useState(0);
  const [insertions, deletions] = DIFF_STEPS[step % DIFF_STEPS.length]!;
  const formattingLocale = useFormattingLocale();
  const changed = step % 2 === 1;
  return (
    <AnimationExampleFrame
      {...props}
      caption={gt`The counters roll, the icon swaps and the arrow turns.`}
      example="micro"
      onPlay={() => setStep((current) => current + 1)}
    >
      <div className="flex h-full flex-col justify-center gap-2.5 px-4">
        <div className="flex items-center gap-2 text-xs">
          <ChevronRightIcon
            className={cn(
              "size-3.5 shrink-0 text-muted-foreground",
              DISCLOSURE_CHEVRON_MOTION_CLASS,
              changed && "rotate-90",
            )}
          />
          {/* oxlint-disable-next-line t3code/no-untranslated-copy -- sample file name */}
          <span className="font-medium">{"App.tsx"}</span>
          <span className="ml-auto flex items-baseline gap-2 font-mono tabular-nums">
            <span className="text-diff-addition-foreground">
              +<RollingNumber text={formatShortDiffCount(insertions, formattingLocale)} />
            </span>
            <span className="text-diff-deletion-foreground">
              -<RollingNumber text={formatShortDiffCount(deletions, formattingLocale)} />
            </span>
          </span>
          <IconSwap swapKey={changed ? "check" : "copy"}>
            {changed ? (
              <CheckIcon className="size-3.5 shrink-0 text-success" />
            ) : (
              <CopyIcon className="size-3.5 shrink-0 text-muted-foreground" />
            )}
          </IconSwap>
        </div>
        <div className="space-y-1.5 ps-5.5">
          <PlaceholderLine className="w-4/5" />
          <PlaceholderLine className="w-3/5" />
        </div>
      </div>
    </AnimationExampleFrame>
  );
}

const SEND_PAUSE_MS = 320;

function LargeTransitionsExample(props: ExampleProps) {
  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,18rem),1fr))] gap-x-6">
      <SendExample {...props} first={false} />
      <SendExample {...props} first />
    </div>
  );
}

function SendExample(props: ExampleProps & { readonly first: boolean }) {
  const gt = useGT();
  const draftKey = `settings-example:${useId()}`;
  const timers = useExampleTimers();
  const roundRef = useRef(0);
  const [sentId, setSentId] = useState<string | null>(null);
  const message = gt`Fix the login bug`;
  const style = useClientSettings((settings) => settings.firstMessageTransition);
  const title = props.first ? gt`First message transition` : gt`Sending in an existing chat`;
  const labels = {
    lift: gt`Lift off`,
    fold: gt({ context: "first message animation" })`Fold`,
    wave: gt`Word wave`,
  };
  const { transitionGroupRef, composerAnchorRef, captureComposerRect } =
    useDraftHeroLayoutTransition(props.first && sentId === null, false, 0);
  const send = () => {
    roundRef.current += 1;
    const messageId = `${draftKey}:${roundRef.current}`;
    const first = props.first ? captureFirstMessage(draftKey, style) : null;
    if (first) captureComposerRect(first);
    flySentMessage(draftKey, messageId, first);
    setSentId(messageId);
  };
  const play = () => {
    timers.clear();
    if (sentId === null) {
      send();
      return;
    }
    setSentId(null);
    timers.after(animationDuration(props.first ? "large" : "send", SEND_PAUSE_MS), send);
  };
  return (
    <div className="flex min-w-0 flex-col">
      <div className="mt-3 flex flex-1 flex-wrap items-center justify-center gap-2">
        <span className="text-xs font-medium">{title}</span>
        {props.first && (
          <ToggleGroup
            aria-label={title}
            disabled={props.disabled || !props.enabled}
            value={[style]}
            onValueChange={(values) => {
              const next = FirstMessageTransition.literals.find((value) => value === values[0]);
              if (next) void updateClientSettings({ firstMessageTransition: next });
            }}
          >
            {FirstMessageTransition.literals.map((value) => (
              <Toggle key={value} value={value}>
                {labels[value]}
              </Toggle>
            ))}
          </ToggleGroup>
        )}
      </div>
      <AnimationExampleFrame
        {...props}
        label={title}
        caption={
          props.first
            ? gt`This speed also applies to other large transitions.`
            : gt`Click the preview to replay the transition.`
        }
        example={props.first ? "large" : "send"}
        onPlay={play}
        replayKey={props.first ? style : "send"}
      >
        <div className="flex h-full flex-col justify-between p-2.5 text-xs">
          {!props.first && <PlaceholderLine className="mt-1 w-2/5" />}
          <div className="flex min-h-6 justify-end" data-message-id={sentId ?? undefined}>
            {sentId === null ? (
              props.first && <PlaceholderLine className="mx-auto mt-3 w-1/2" />
            ) : (
              <span
                className="rounded-2xl bg-message px-2.5 py-1 text-message-foreground"
                data-user-message-bubble=""
              >
                <span data-user-message-body="true">{message}</span>
              </span>
            )}
          </div>
          <div
            ref={transitionGroupRef}
            className={props.first && sentId === null ? "mb-5" : undefined}
          >
            <div
              ref={composerAnchorRef}
              data-chat-composer-surface="true"
              className="flex h-7 items-center gap-2 rounded-lg border border-border/60 bg-background ps-2.5 pe-1"
            >
              <span className="min-w-0 flex-1 truncate">
                {sentId === null ? (
                  <span
                    ref={(node) =>
                      node ? registerComposerEditor(draftKey, () => node) : undefined
                    }
                  >
                    {message}
                  </span>
                ) : null}
              </span>
              <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
                <ArrowUpIcon className="size-3" />
              </span>
            </div>
          </div>
        </div>
      </AnimationExampleFrame>
    </div>
  );
}

function SmoothScrollbarExample(props: ExampleProps) {
  const gt = useGT();
  const [scrollElement, setScrollElement] = useState<HTMLDivElement | null>(null);
  const play = () => {
    if (!scrollElement) return;
    const maxScroll = scrollElement.scrollHeight - scrollElement.clientHeight;
    // The whole travel stays under one viewport, so the real thumb glides instead of snapping.
    scrollElement.scrollTo({
      top: scrollElement.scrollTop > maxScroll / 2 ? 0 : maxScroll,
      behavior: "instant",
    });
  };
  return (
    <AnimationExampleFrame
      {...props}
      caption={gt`The scrollbar thumb glides to its new position.`}
      example="scrollbar"
      onPlay={play}
    >
      <div className="relative h-full">
        <div className="h-full overflow-y-auto px-3 py-2" ref={setScrollElement}>
          <div className="space-y-2.5">
            {Array.from({ length: 12 }, (_, line) => (
              <PlaceholderLine
                className={
                  line % 4 === 3 ? "ms-auto w-2/5 bg-primary/15" : line % 2 ? "w-3/5" : "w-4/5"
                }
                key={line}
              />
            ))}
          </div>
        </div>
        <SmoothScrollbar scrollElement={scrollElement} />
      </div>
    </AnimationExampleFrame>
  );
}

function PresentationEntry(props: {
  readonly animate: boolean;
  readonly children: ReactNode;
  readonly className?: string;
  readonly kind: ChatPresentationMotionKind;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const { animate, kind } = props;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- an entry plays the chat's real entry motion once, when it mounts
  useLayoutEffect(() => {
    const element = ref.current;
    if (!animate || !element || prefersReducedMotion() || typeof element.animate !== "function")
      return;
    const animation = chatPresentationAnimation(kind, 0, false);
    return startPresentationAnimation(element, animation.keyframes, animation.options).cancel;
  }, [animate, kind]);
  return (
    <div className={props.className} ref={ref}>
      {props.children}
    </div>
  );
}

const PRESENTATION_STEP_MS = 300;

function MessageAnimationExample(props: ExampleProps) {
  const gt = useGT();
  const timers = useExampleTimers();
  const [playback, setPlayback] = useState({ round: 0, shown: 3, animate: false });
  const play = () => {
    timers.clear();
    const animate = props.enabled;
    setPlayback((current) => ({ round: current.round + 1, shown: 0, animate }));
    for (const shown of [1, 2, 3]) {
      timers.after(animationDuration("presentation", shown * PRESENTATION_STEP_MS - 180), () =>
        setPlayback((current) => ({ ...current, shown })),
      );
    }
  };
  const entries = [
    <PresentationEntry
      animate={playback.animate}
      className="flex items-center gap-1.5 text-muted-foreground"
      key={`${playback.round}:status`}
      kind="status"
    >
      <CheckIcon className="size-3 shrink-0 text-success" />
      <PlaceholderLine className="w-24" />
    </PresentationEntry>,
    <PresentationEntry
      animate={playback.animate}
      className="me-auto w-4/5 space-y-1.5 rounded-xl bg-message px-2.5 py-2 text-message-foreground"
      key={`${playback.round}:assistant`}
      kind="assistant"
    >
      <PlaceholderLine className="w-full bg-current opacity-20" />
      <PlaceholderLine className="w-3/5 bg-current opacity-20" />
    </PresentationEntry>,
    <PresentationEntry
      animate={playback.animate}
      className="flex items-center gap-1.5"
      key={`${playback.round}:result`}
      kind="result"
    >
      <FileIcon className="size-3 shrink-0 text-muted-foreground" />
      {/* oxlint-disable-next-line t3code/no-untranslated-copy -- sample file name */}
      <span className="font-medium">{"App.tsx"}</span>
      <span className="font-mono text-diff-addition-foreground">+12</span>
      <span className="font-mono text-diff-deletion-foreground">-3</span>
    </PresentationEntry>,
  ];
  return (
    <AnimationExampleFrame
      {...props}
      caption={gt`A status update, a reply and a changed file fade and slide in.`}
      example="presentation"
      onPlay={play}
    >
      <div className="flex h-full flex-col gap-2 px-3 py-3 text-xs">
        {entries.slice(0, playback.shown)}
      </div>
    </AnimationExampleFrame>
  );
}

const STREAM_CHUNKS = 5;
const STREAM_CHUNK_MS = 180;

function StreamingAnimationExample(props: ExampleProps) {
  const gt = useGT();
  const timers = useExampleTimers();
  const reply = gt`Found it. The login form sends an expired token, so I refresh it first.`;
  const characters = Array.from(reply);
  const [stream, setStream] = useState({ id: 0, chunks: STREAM_CHUNKS, streaming: false });
  const text = characters
    .slice(0, Math.ceil((characters.length * stream.chunks) / STREAM_CHUNKS))
    .join("");
  const motion = useStreamingTextMotion({
    enabled: props.enabled,
    text,
    streamId: `settings-example:${stream.id}`,
    isStreaming: stream.streaming,
    animateInitialStreamChunk: false,
  });
  const play = () => {
    timers.clear();
    setStream((current) => ({ id: current.id + 1, chunks: 0, streaming: true }));
    for (let chunks = 1; chunks <= STREAM_CHUNKS; chunks += 1) {
      timers.after(animationDuration("streaming", chunks * STREAM_CHUNK_MS), () =>
        setStream((current) => ({ ...current, chunks, streaming: chunks < STREAM_CHUNKS })),
      );
    }
  };
  const parts: ReactNode[] = [];
  let cursor = 0;
  for (const frame of motion.frames) {
    if (frame.sourceStart < cursor || frame.sourceEnd > text.length) continue;
    parts.push(
      <Fragment key={`text:${cursor}`}>{text.slice(cursor, frame.sourceStart)}</Fragment>,
      <StreamingLabelText
        key={`frame:${frame.generation}`}
        motion={{
          animationTimeMs: motion.animationTimeMs,
          frame,
          graphemeIndexStart: 0,
          sourceStart: frame.sourceStart,
        }}
        text={text.slice(frame.sourceStart, frame.sourceEnd)}
      />,
    );
    cursor = frame.sourceEnd;
  }
  parts.push(<Fragment key={`text:${cursor}`}>{text.slice(cursor)}</Fragment>);
  return (
    <AnimationExampleFrame
      {...props}
      caption={gt`The reply fades in character by character.`}
      example="streaming"
      onPlay={play}
    >
      <div className="flex h-full items-center px-3">
        <div className="me-auto grid max-w-[90%] rounded-xl bg-message px-2.5 py-2 text-xs leading-relaxed text-message-foreground">
          <span className="invisible col-start-1 row-start-1">{reply}</span>
          <span className="col-start-1 row-start-1">{parts}</span>
        </div>
      </div>
    </AnimationExampleFrame>
  );
}

const ANIMATION_EXAMPLES = {
  "chat.microAnimations": MicroAnimationsExample,
  "chat.largeTransitions": LargeTransitionsExample,
  "chat.smoothScrollbar": SmoothScrollbarExample,
  "chat.presentationMotion": MessageAnimationExample,
  "chat.characterStreamingMotion": StreamingAnimationExample,
} as const;

/** Playable examples for the animation switches, keyed by the row they sit under. */
export function animationSettingExamples(
  features: readonly BetterT3FeatureControlStateV1[],
  translate: Translate,
): Partial<Record<BetterT3FeatureId, ReactNode>> {
  return Object.fromEntries(
    Object.entries(ANIMATION_EXAMPLES).map(([featureId, Example]) => {
      const feature = features.find(({ descriptor }) => descriptor.id === featureId);
      return [
        featureId,
        <Example
          disabled={feature?.availability.state !== "available"}
          enabled={feature?.value === true}
          key={featureId}
          label={translate(`betterT3.${featureId as keyof typeof ANIMATION_EXAMPLES}.label`)}
        />,
      ];
    }),
  );
}
