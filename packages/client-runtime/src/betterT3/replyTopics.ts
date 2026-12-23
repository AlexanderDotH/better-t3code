import type {
  EnvironmentId,
  OrchestrationV2ThreadShell,
  ScopedThreadRef,
  ThreadId,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { type AsyncResult, Atom, type AtomRegistry } from "effect/reactivity";

import { arrayElementsEqual, parseThreadKey, threadKey } from "../state/entities.ts";
import type { EnvironmentThreadShell } from "../state/models.ts";
import type { EnvironmentShellState } from "../state/shell.ts";

const EMPTY_TOPICS: ReadonlyArray<EnvironmentThreadShell> = Object.freeze([]);
const emptyReplyTopicsAtom = Atom.make(EMPTY_TOPICS);

/** Mounts the family of a thread and reads it again when one of its reply topics settles. */
export function betterT3MountReplyTopics<E>(family: {
  readonly mount: (
    registry: AtomRegistry.AtomRegistry,
    environmentId: EnvironmentId,
    threadId: ThreadId,
  ) => () => void;
  readonly refresh: (
    registry: AtomRegistry.AtomRegistry,
    environmentId: EnvironmentId,
    threadId: ThreadId,
  ) => void;
  readonly shellStateAtom: (
    environmentId: EnvironmentId,
  ) => Atom.Atom<AsyncResult.AsyncResult<EnvironmentShellState, E>>;
  readonly shellStateValue: (
    state: AsyncResult.AsyncResult<EnvironmentShellState, E>,
  ) => EnvironmentShellState | null;
}) {
  const { mount, refresh, shellStateAtom, shellStateValue } = family;
  return (registry: AtomRegistry.AtomRegistry, ref: ScopedThreadRef) => {
    const release = mount(registry, ref.environmentId, ref.threadId);
    let previousState: EnvironmentShellState | null = null;
    let previousThreads: ReadonlyArray<OrchestrationV2ThreadShell> | undefined;
    const unsubscribe = registry.subscribe(
      shellStateAtom(ref.environmentId),
      (result) => {
        const state = shellStateValue(result);
        const threads = state === null ? undefined : Option.getOrUndefined(state.snapshot)?.threads;
        const replyRemoved =
          state !== null &&
          previousState !== null &&
          state.generation === previousState.generation &&
          state.removedAt !== previousState.removedAt &&
          previousThreads?.some(
            (thread) =>
              thread.messageReply?.sourceThreadId === ref.threadId &&
              (state.removedAt.get(thread.id) ?? 0) >
                (previousState?.removedAt.get(thread.id) ?? 0),
          );
        previousState = state;
        previousThreads = threads;
        // A settled reply can leave the live shell while remaining in the family.
        if (replyRemoved) refresh(registry, ref.environmentId, ref.threadId);
      },
      { immediate: true },
    );
    return () => {
      unsubscribe();
      release();
    };
  };
}

export function betterT3ReplyTopicsAtom(
  environmentThreadsAtom: (
    environmentId: EnvironmentId,
  ) => Atom.Atom<ReadonlyArray<OrchestrationV2ThreadShell>>,
  quietThreadShellAtomFamily: (key: string) => Atom.Atom<EnvironmentThreadShell | null>,
) {
  const replyTopicsAtomFamily = Atom.family((key: string) => {
    const ref = parseThreadKey(key);
    let previous = EMPTY_TOPICS;
    return Atom.make((get) => {
      const next: EnvironmentThreadShell[] = [];
      for (const thread of get(environmentThreadsAtom(ref.environmentId))) {
        if (thread.messageReply?.sourceThreadId !== ref.threadId || thread.deletedAt != null)
          continue;
        const topic = get(
          quietThreadShellAtomFamily(
            threadKey({ environmentId: ref.environmentId, threadId: thread.id }),
          ),
        );
        if (topic !== null) next.push(topic);
      }
      if (!arrayElementsEqual(previous, next)) previous = next;
      return previous;
    }).pipe(Atom.withLabel(`environment-reply-topics:${key}`));
  });

  return (ref: ScopedThreadRef | null) =>
    ref === null ? emptyReplyTopicsAtom : replyTopicsAtomFamily(threadKey(ref));
}
