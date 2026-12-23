import * as Equal from "effect/Equal";
import type { SnoozePresetSetting } from "@t3tools/contracts/settings";
import type {
  effectiveSnoozed,
  hasQueuedTurnStart,
  resolveSnoozePreset,
  ThreadSnoozeShell,
} from "../state/threadSettled.ts";

type QueuedThreadShell = Parameters<typeof hasQueuedTurnStart>[0];

const DAY_MS = 24 * 60 * 60 * 1_000;

export interface SettlementThreadShell extends ThreadSnoozeShell {
  readonly createdAt: string;
  readonly updatedAt?: string;
  readonly settledOverride: "settled" | "active" | null;
  readonly settledAt: string | null;
  readonly pinnedAt?: string | null;
}

export type ChangeRequestStateLike = "open" | "closed" | "merged";

export interface ChangeRequestSettleSource {
  readonly state: ChangeRequestStateLike;
  readonly updatedAt?: string | null | undefined;
}

/** What the settle rules need to know about the thread's own timeline. */
export type ThreadActivitySource = Pick<
  SettlementThreadShell,
  "createdAt" | "latestUserMessageAt" | "latestTurn" | "latestRun"
>;

function threadUserActivityAnchorAt(thread: ThreadActivitySource): string {
  const messageAt = thread.latestUserMessageAt;
  const requestedAt = (thread.latestRun ?? thread.latestTurn)?.requestedAt;
  let anchor = thread.createdAt;
  for (const candidate of [messageAt, requestedAt]) {
    if (candidate != null && Date.parse(candidate) > Date.parse(anchor)) {
      anchor = candidate;
    }
  }
  return anchor;
}

export function changeRequestAutoSettles(
  changeRequest: ChangeRequestSettleSource | null | undefined,
  options: {
    readonly autoSettleOnMerge?: boolean | undefined;
    readonly thread?: ThreadActivitySource | null | undefined;
  } = {},
): boolean {
  if (changeRequest == null) return false;
  const terminal =
    changeRequest.state === "closed" ||
    (changeRequest.state === "merged" && options.autoSettleOnMerge !== false);
  if (!terminal) return false;
  if (changeRequest.updatedAt == null || options.thread == null) return true;
  const updatedAtMs = Date.parse(changeRequest.updatedAt);
  const anchorAtMs = Date.parse(threadUserActivityAnchorAt(options.thread));
  // Malformed timestamps fall back to settling, matching servers that never
  // report updatedAt.
  if (Number.isNaN(updatedAtMs) || Number.isNaN(anchorAtMs)) return true;
  return updatedAtMs >= anchorAtMs;
}

export function threadLastActivityAt(shell: QueuedThreadShell): string | null {
  const run = shell.latestRun ?? shell.latestTurn;
  let latest: string | null = null;
  let latestTimestamp = Number.NEGATIVE_INFINITY;
  for (const candidate of [
    shell.latestUserMessageAt,
    run?.requestedAt,
    run?.startedAt,
    run?.completedAt,
  ]) {
    if (candidate == null) continue;
    const timestamp = Date.parse(candidate);
    if (timestamp > latestTimestamp) {
      latest = candidate;
      latestTimestamp = timestamp;
    }
  }
  return latest;
}

export type ThreadSidebarLifecycle = "active" | "pinned" | "settled" | "snoozed";

export interface ThreadSidebarLifecycleOptions {
  readonly now: string;
  readonly autoSettleAfterDays: number | null;
  readonly autoSettleOnMerge?: boolean;
  readonly changeRequest?: ChangeRequestSettleSource | null;
  readonly supportsSettlement: boolean;
  readonly supportsSnooze: boolean;
}

/**
 * Reads a server value against the editor's writes still in flight. Matching one acknowledges
 * it and every earlier write; anything else came from elsewhere and replaces the draft.
 */
export function reconcileSnoozeDraft<T>(
  pending: ReadonlyArray<T>,
  saved: T,
): { readonly adopt: true } | { readonly adopt: false; readonly pending: ReadonlyArray<T> } {
  const acknowledged = pending.findIndex((snapshot) => Equal.equals(snapshot, saved));
  return acknowledged === -1
    ? { adopt: true }
    : { adopt: false, pending: pending.slice(acknowledged + 1) };
}

export function betterT3ThreadSettled(rules: {
  readonly hasQueuedTurnStart: typeof hasQueuedTurnStart;
  readonly effectiveSnoozed: typeof effectiveSnoozed;
  readonly resolveSnoozePreset: typeof resolveSnoozePreset;
}) {
  const { hasQueuedTurnStart, effectiveSnoozed, resolveSnoozePreset } = rules;

  function canSettle(
    shell: Pick<
      SettlementThreadShell,
      | "hasPendingApprovals"
      | "hasPendingUserInput"
      | "session"
      | "runtime"
      | "latestUserMessageAt"
      | "latestTurn"
      | "latestRun"
      | "source"
      | "pendingSubagentRequest"
      | "pendingGuestMessageCount"
    >,
    options: { readonly now: string },
  ): boolean {
    if (shell.hasPendingApprovals || shell.hasPendingUserInput) return false;
    if (
      shell.source?.pendingRuntimeRequest != null ||
      shell.pendingSubagentRequest != null ||
      (shell.pendingGuestMessageCount ?? 0) > 0
    )
      return false;
    const runtime = shell.runtime ?? shell.session;
    if (runtime?.status === "starting" || runtime?.status === "running") return false;
    // Queued work is as blocked-on-progress as a live session: settling it
    // (or auto-settling it on a closed PR) would hide a just-requested turn.
    if (hasQueuedTurnStart(shell, options)) return false;
    return true;
  }

  function effectiveSettled(
    shell: SettlementThreadShell,
    options: {
      readonly now: string;
      readonly autoSettleAfterDays: number | null;
      readonly autoSettleOnMerge?: boolean;
      readonly changeRequest?: ChangeRequestSettleSource | null;
    },
  ): boolean {
    // Blocked work must remain visible even when a user explicitly settled it.
    if (shell.hasPendingApprovals || shell.hasPendingUserInput) return false;
    if (
      shell.source?.pendingRuntimeRequest != null ||
      shell.pendingSubagentRequest != null ||
      (shell.pendingGuestMessageCount ?? 0) > 0
    )
      return false;
    const runtime = shell.runtime ?? shell.session;
    if (runtime?.status === "starting" || runtime?.status === "running") return false;
    if (hasQueuedTurnStart(shell, { now: options.now })) {
      const serverAdjudicated =
        shell.settledOverride === "settled" &&
        shell.settledAt !== null &&
        shell.latestUserMessageAt != null &&
        Date.parse(shell.settledAt) >= Date.parse(shell.latestUserMessageAt);
      if (!serverAdjudicated) return false;
    }
    if (shell.settledOverride === "settled") return true;
    // "active" is the explicit keep-active pin: it suppresses auto-settle
    // until real activity clears it server-side.
    if (shell.settledOverride === "active") return false;
    if (
      changeRequestAutoSettles(options.changeRequest, {
        autoSettleOnMerge: options.autoSettleOnMerge,
        thread: shell,
      })
    ) {
      return true;
    }
    // An open PR is unfinished business regardless of how long the thread has
    // been quiet: review can take days, and hiding the thread would bury the
    // work waiting on it. A configured merge, a close, or an explicit user
    // settle resolves it.
    if (options.changeRequest?.state === "open") return false;
    if (options.autoSettleAfterDays === null) return false;

    const lastActivityAt = threadLastActivityAt(shell);
    if (lastActivityAt === null) return false;

    // threadLastActivityAt only returns candidates whose Date.parse beat
    // -Infinity, so this parse is a real number; a malformed `now` yields NaN,
    // the comparison is false, and the thread stays active (never a surprise
    // auto-settle on bad input).
    return (
      Date.parse(lastActivityAt) < Date.parse(options.now) - options.autoSettleAfterDays * DAY_MS
    );
  }

  function resolveThreadSidebarLifecycle(
    shell: SettlementThreadShell,
    options: ThreadSidebarLifecycleOptions,
  ): ThreadSidebarLifecycle {
    if (options.supportsSnooze && effectiveSnoozed(shell, { now: options.now })) {
      return "snoozed";
    }
    if (shell.pinnedAt != null) return "pinned";
    if (
      options.supportsSettlement &&
      effectiveSettled(shell, {
        now: options.now,
        autoSettleAfterDays: options.autoSettleAfterDays,
        ...(options.autoSettleOnMerge === undefined
          ? {}
          : { autoSettleOnMerge: options.autoSettleOnMerge }),
        ...(options.changeRequest === undefined ? {} : { changeRequest: options.changeRequest }),
      })
    ) {
      return "settled";
    }
    return "active";
  }

  /**
   * Orders editor rows the way the menu lists them: soonest wake first, with options that
   * have no wake right now (a passed "Today") last. Ties keep their current order.
   */
  function sortSnoozeRows<K>(
    presets: ReadonlyArray<SnoozePresetSetting>,
    keys: ReadonlyArray<K>,
    now: Date,
  ): { readonly presets: ReadonlyArray<SnoozePresetSetting>; readonly keys: ReadonlyArray<K> } {
    const order = presets
      .map((preset, index) => ({
        index,
        wake: resolveSnoozePreset(preset, now)?.snoozedUntil ?? null,
      }))
      .sort((a, b) =>
        a.wake === b.wake
          ? 0
          : a.wake === null
            ? 1
            : b.wake === null
              ? -1
              : a.wake < b.wake
                ? -1
                : 1,
      );
    return {
      presets: order.map(({ index }) => presets[index]!),
      keys: order.map(({ index }) => keys[index]!),
    };
  }

  return { canSettle, effectiveSettled, resolveThreadSidebarLifecycle, sortSnoozeRows };
}
