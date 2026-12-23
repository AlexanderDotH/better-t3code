import type { ScopedProjectRef, ScopedThreadRef } from "@t3tools/contracts";
import {
  scopeProjectRef,
  scopeThreadRef,
  scopedProjectKey,
  scopedThreadKey,
} from "../environment/scoped.ts";
import type { EnvironmentProject, EnvironmentThreadShell } from "../state/models.ts";

/**
 * Splits projects by a device's hidden list. Lists drop hidden projects before grouping, so a
 * group with one hidden checkout shows the others.
 */
export function partitionHiddenProjects<
  TProject extends Pick<EnvironmentProject, "environmentId" | "id">,
>(
  projects: ReadonlyArray<TProject>,
  hiddenProjectKeys: ReadonlyArray<string>,
): { readonly listed: ReadonlyArray<TProject>; readonly hidden: ReadonlyArray<TProject> } {
  if (hiddenProjectKeys.length === 0) return { listed: projects, hidden: [] };
  const hiddenKeys = new Set(hiddenProjectKeys);
  const listed: TProject[] = [];
  const hidden: TProject[] = [];
  for (const project of projects) {
    const key = scopedProjectKey(scopeProjectRef(project.environmentId, project.id));
    (hiddenKeys.has(key) ? hidden : listed).push(project);
  }
  return { listed, hidden };
}

export function areProjectsHidden(
  hiddenProjectKeys: ReadonlyArray<string>,
  refs: ReadonlyArray<ScopedProjectRef>,
): boolean {
  return refs.length > 0 && refs.every((ref) => hiddenProjectKeys.includes(scopedProjectKey(ref)));
}

export function withProjectsHidden(
  hiddenProjectKeys: ReadonlyArray<string>,
  refs: ReadonlyArray<ScopedProjectRef>,
  hidden: boolean,
): string[] {
  const keys = new Set(refs.map(scopedProjectKey));
  const others = hiddenProjectKeys.filter((key) => !keys.has(key));
  return hidden ? [...others, ...keys] : others;
}

/** Keeps the setting bounded when hidden threads are deleted from another device. */
export const HIDDEN_THREAD_KEY_LIMIT = 500;

type HideableThread = Pick<
  EnvironmentThreadShell,
  "environmentId" | "id" | "hasPendingApprovals" | "hasPendingUserInput" | "pendingSubagentRequest"
>;

function threadAwaitsUser(thread: HideableThread): boolean {
  return (
    thread.hasPendingApprovals ||
    thread.hasPendingUserInput ||
    thread.pendingSubagentRequest != null
  );
}

/**
 * Splits threads by a device's hidden list. A hidden thread that waits for the user's answer or
 * approval stays listed until it no longer waits, so a question is never out of sight.
 */
export function partitionHiddenThreads<TThread extends HideableThread>(
  threads: ReadonlyArray<TThread>,
  hiddenThreadKeys: ReadonlyArray<string>,
): { readonly listed: ReadonlyArray<TThread>; readonly hidden: ReadonlyArray<TThread> } {
  if (hiddenThreadKeys.length === 0) return { listed: threads, hidden: [] };
  const hiddenKeys = new Set(hiddenThreadKeys);
  const listed: TThread[] = [];
  const hidden: TThread[] = [];
  for (const thread of threads) {
    const key = scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
    (hiddenKeys.has(key) && !threadAwaitsUser(thread) ? hidden : listed).push(thread);
  }
  return { listed, hidden };
}

export function areThreadsHidden(
  hiddenThreadKeys: ReadonlyArray<string>,
  refs: ReadonlyArray<ScopedThreadRef>,
): boolean {
  return refs.length > 0 && refs.every((ref) => hiddenThreadKeys.includes(scopedThreadKey(ref)));
}

export function withThreadsHidden(
  hiddenThreadKeys: ReadonlyArray<string>,
  refs: ReadonlyArray<ScopedThreadRef>,
  hidden: boolean,
): string[] {
  const keys = new Set(refs.map(scopedThreadKey));
  const others = hiddenThreadKeys.filter((key) => !keys.has(key));
  return hidden ? [...others, ...keys].slice(-HIDDEN_THREAD_KEY_LIMIT) : others;
}
