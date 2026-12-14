import { animationDuration } from "~/animationSpeed";
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { MessagesTimelineRow } from "./MessagesTimeline.logic";

const DURATION_MS = 220;
const EMPTY_IDS: ReadonlySet<string> = new Set();
type RowMotion = { entering: ReadonlySet<string>; exiting: ReadonlySet<string> };
export const ChatRowMotionContext = createContext<RowMotion>({
  entering: EMPTY_IDS,
  exiting: EMPTY_IDS,
});

/** Rows that only report that the agent is busy. They come and go at the end of the list. */
export function isStatusRow(row: MessagesTimelineRow) {
  return row.kind === "thinking" || row.kind === "working";
}

function mergeExitingRows(
  previous: readonly MessagesTimelineRow[],
  next: MessagesTimelineRow[],
  exiting: ReadonlySet<string>,
) {
  const nextIds = new Set(next.map((row) => row.id));
  const before = new Map<string | null, MessagesTimelineRow[]>();
  let anchor: string | null = null;
  for (let index = previous.length - 1; index >= 0; index--) {
    const row = previous[index]!;
    if (nextIds.has(row.id)) anchor = row.id;
    else if (exiting.has(row.id)) {
      const group = before.get(anchor) ?? [];
      group.unshift(row);
      before.set(anchor, group);
    }
  }
  return [
    ...next.flatMap((row) => [...(before.get(row.id) ?? []), row]),
    ...(before.get(null) ?? []),
  ];
}

/** Retain removed status rows only during a status change, never during history restoration. */
export function useChatRowPresence(
  source: MessagesTimelineRow[],
  identity: string,
  enabled: boolean,
  foldRevision?: ReadonlySet<unknown>,
) {
  const [stored, setStored] = useState(() => ({
    source,
    rows: source,
    identity,
    enabled,
    foldRevision,
    entering: EMPTY_IDS,
    exiting: EMPTY_IDS,
    deadline: 0,
  }));
  let state = stored;
  if (stored.source !== source || stored.identity !== identity || stored.enabled !== enabled) {
    const reset = !enabled || !stored.enabled || stored.identity !== identity;
    const sameStructure =
      stored.foldRevision === foldRevision &&
      source.length === stored.source.length &&
      source[0]?.id === stored.source[0]?.id &&
      source.at(-1)?.id === stored.source.at(-1)?.id;
    if (reset || (!stored.deadline && sameStructure)) {
      state = {
        ...stored,
        source,
        rows: source,
        identity,
        enabled,
        foldRevision,
        entering: EMPTY_IDS,
        exiting: EMPTY_IDS,
        deadline: 0,
      };
    } else {
      const previousById = new Map(stored.source.map((row) => [row.id, row]));
      const nextIds = new Set(source.map((row) => row.id));
      const foldChanged =
        !reset &&
        source.some((row) => {
          const prior = previousById.get(row.id);
          return (
            row.kind === "turn-fold" &&
            prior?.kind === "turn-fold" &&
            row.expanded !== prior.expanded
          );
        });
      const statusChanged =
        !reset &&
        (source.some((row) => isStatusRow(row) && !previousById.has(row.id)) ||
          stored.source.some((row) => isStatusRow(row) && !nextIds.has(row.id)));
      const changed = foldChanged || statusChanged;
      const retain = !reset && (changed || stored.deadline > 0);
      const last = source.at(-1);
      const replaced = last !== undefined && !previousById.has(last.id);
      // Rows a fold closes leave at once, as a closing detail panel does (see ChatDetailPanel).
      // So does a status row with new content in its place: the list would scroll both ways.
      const exiting = retain
        ? new Set(
            stored.rows
              .filter(
                (row) =>
                  !replaced &&
                  !nextIds.has(row.id) &&
                  (isStatusRow(row) || stored.exiting.has(row.id)),
              )
              .map((row) => row.id),
          )
        : EMPTY_IDS;
      const entering = retain
        ? new Set(
            source
              .filter(
                (row) =>
                  stored.exiting.has(row.id) ||
                  (stored.entering.has(row.id) && stored.deadline > 0) ||
                  (!previousById.has(row.id) && (foldChanged || isStatusRow(row))),
              )
              .map((row) => row.id),
          )
        : EMPTY_IDS;
      const moving = entering.size > 0 || exiting.size > 0;
      state = {
        source,
        identity,
        enabled,
        foldRevision,
        rows: exiting.size ? mergeExitingRows(stored.rows, source, exiting) : source,
        entering: moving ? entering : EMPTY_IDS,
        exiting: moving ? exiting : EMPTY_IDS,
        deadline: moving ? (changed ? stored.deadline + 1 : stored.deadline) : 0,
      };
    }
    setStored(state);
  }
  const deadline = state.deadline;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keep rows mounted until their DOM exit animations finish.
  useEffect(() => {
    if (!deadline) return;
    const timer = setTimeout(
      () =>
        setStored((current) =>
          current.deadline === deadline
            ? {
                ...current,
                rows: current.source,
                entering: EMPTY_IDS,
                exiting: EMPTY_IDS,
                deadline: 0,
              }
            : current,
        ),
      animationDuration("presentation", DURATION_MS) + 40,
    );
    return () => clearTimeout(timer);
  }, [deadline]);
  return state;
}

export function ChatTimelineRowMotion({
  id,
  status = false,
  children,
  className,
}: {
  id: string;
  /** A status row takes its height at once, so the list follows it in one scroll. */
  status?: boolean;
  children: ReactNode;
  className: string;
}) {
  const motion = useContext(ChatRowMotionContext);
  const entering = motion.entering.has(id);
  const exiting = motion.exiting.has(id);
  const ref = useRef<HTMLDivElement>(null);
  const animation = useRef<Animation | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keep rows mounted until their DOM exit animations finish.
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const interrupted = animation.current ? element.getBoundingClientRect().height : null;
    animation.current?.cancel();
    animation.current = null;
    element.style.removeProperty("overflow");
    element.style.removeProperty("height");
    if ((!entering && !exiting) || !element.animate) return;
    const bounds = element.getBoundingClientRect();
    if (
      document.visibilityState !== "visible" ||
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ||
      bounds.bottom <= 0 ||
      bounds.top >= window.innerHeight
    ) {
      if (exiting) element.style.height = "0px";
      return;
    }
    const height = [
      `${interrupted ?? (entering ? 0 : bounds.height)}px`,
      `${exiting ? 0 : bounds.height}px`,
    ];
    element.style.removeProperty("height");
    element.style.overflow = "clip";
    const next = element.animate(
      {
        ...(status && !exiting ? {} : { height }),
        opacity: exiting ? [1, 0] : [0, 1],
      },
      {
        duration: animationDuration("presentation", DURATION_MS),
        easing: "cubic-bezier(0.16, 1, 0.3, 1)",
        fill: "both",
      },
    );
    animation.current = next;
    next.onfinish = () => {
      if (animation.current !== next || exiting) return;
      next.cancel();
      animation.current = null;
      element.style.removeProperty("overflow");
    };
  }, [entering, exiting, status]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keep rows mounted until their DOM exit animations finish.
  useEffect(() => () => animation.current?.cancel(), []);
  return (
    <div
      ref={ref}
      className={className}
      data-timeline-root="true"
      inert={exiting}
      aria-hidden={exiting || undefined}
    >
      {children}
    </div>
  );
}
