import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { ScopedThreadRef } from "@t3tools/contracts";
import { type AnyRouter, useRouter, useRouterState } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { getAppModalReturnSplitGroupId } from "./components/sidebar/mainAppLocation";
import { useShownThreadRouteTarget } from "./hooks/useShownThreadRouteTarget";
import { resolveStorage } from "./lib/storage";
import { randomUUID } from "./lib/utils";
import { buildThreadRouteParams, isThreadRoutePathname } from "./threadRoutes";

declare module "@tanstack/react-router" {
  interface HistoryState {
    splitGroupId?: string;
  }
}

const SplitGroupSchema = Schema.Struct({
  id: Schema.NonEmptyString,
  left: ScopedThreadRef,
  right: ScopedThreadRef,
  activeSide: Schema.Literals(["left", "right"]),
  splitRatio: Schema.Number.check(Schema.isGreaterThan(0), Schema.isLessThan(1)),
});
export type SplitGroup = typeof SplitGroupSchema.Type;
export type SplitSide = SplitGroup["activeSide"];

function sameThread(a: ScopedThreadRef, b: ScopedThreadRef) {
  return a.threadId === b.threadId && a.environmentId === b.environmentId;
}

function sideFor(group: SplitGroup, ref: ScopedThreadRef): SplitSide | null {
  return sameThread(group.left, ref) ? "left" : sameThread(group.right, ref) ? "right" : null;
}

function pairKey(left: ScopedThreadRef, right: ScopedThreadRef) {
  return JSON.stringify([scopedThreadKey(left), scopedThreadKey(right)].sort());
}

const isSplitGroup = Schema.is(SplitGroupSchema);

function restoreGroups(value: unknown): readonly SplitGroup[] {
  if (!value || typeof value !== "object" || !("groups" in value) || !Array.isArray(value.groups))
    return [];
  const ids = new Set<string>();
  const pairs = new Set<string>();
  return value.groups.filter((group): group is SplitGroup => {
    if (!isSplitGroup(group) || sameThread(group.left, group.right)) return false;
    const pair = pairKey(group.left, group.right);
    if (ids.has(group.id) || pairs.has(pair)) return false;
    ids.add(group.id);
    pairs.add(pair);
    return true;
  });
}

interface SplitState {
  readonly groups: readonly SplitGroup[];
  create(current: ScopedThreadRef, added: ScopedThreadRef, side: SplitSide): SplitGroup;
  remove(id: string): void;
  forgetThread(ref: ScopedThreadRef): void;
  resize(id: string, ratio: number): void;
  activate(id: string, side: SplitSide): void;
}

export const useSplitStore = create<SplitState>()(
  persist(
    (set, get) => ({
      groups: [],
      create(current, added, side) {
        if (sameThread(current, added)) throw new Error("Cannot pair a thread with itself");
        const { groups } = get();
        const previous = groups.find((group) => sideFor(group, current) && sideFor(group, added));
        const next = {
          id: previous?.id ?? randomUUID(),
          left: side === "left" ? added : current,
          right: side === "right" ? added : current,
          activeSide: side,
          splitRatio: previous?.splitRatio ?? 0.5,
        };
        set({ groups: [next, ...groups.filter((group) => group !== previous)] });
        return next;
      },
      remove: (id) => set(({ groups }) => ({ groups: groups.filter((group) => group.id !== id) })),
      forgetThread(ref) {
        const { groups } = get();
        const kept = groups.filter((group) => !sideFor(group, ref));
        if (kept.length !== groups.length) set({ groups: kept });
      },
      resize(id, ratio) {
        if (!(ratio > 0 && ratio < 1)) return;
        set(({ groups }) => ({
          groups: groups.map((group) =>
            group.id === id ? { ...group, splitRatio: ratio } : group,
          ),
        }));
      },
      activate(id, side) {
        const { groups } = get();
        if (!groups.some((group) => group.id === id && group.activeSide !== side)) return;
        set({
          groups: groups.map((group) => (group.id === id ? { ...group, activeSide: side } : group)),
        });
      },
    }),
    {
      name: "t3code:split-chat",
      version: 1,
      storage: createJSONStorage(() =>
        resolveStorage(typeof window === "undefined" ? undefined : window.localStorage),
      ),
      partialize: ({ groups }) => ({ groups }),
      merge: (saved, state) => ({ ...state, groups: restoreGroups(saved) }),
    },
  ),
);

function navigateSingle(router: AnyRouter, ref: ScopedThreadRef) {
  return router.navigate({
    to: "/$environmentId/$threadId",
    params: buildThreadRouteParams(ref),
    replace: true,
    resetScroll: false,
  });
}

export function activeSplitSurvivor(router: AnyRouter, removed: ScopedThreadRef) {
  const { state, pathname } = router.state.location;
  const id = state?.splitGroupId;
  const group = id && useSplitStore.getState().groups.find((entry) => entry.id === id);
  if (
    !group ||
    (!isThreadRoutePathname(pathname, group.left) && !isThreadRoutePathname(pathname, group.right))
  )
    return null;
  const side = sideFor(group, removed);
  return side === null ? null : side === "left" ? group.right : group.left;
}

export function forgetMissingSplitThread(router: AnyRouter, ref: ScopedThreadRef) {
  const survivor = activeSplitSurvivor(router, ref);
  if (survivor) void navigateSingle(router, survivor);
  useSplitStore.getState().forgetThread(ref);
}

export function useSplitChat() {
  const router = useRouter();
  const { shownTarget, modalOpen } = useShownThreadRouteTarget();
  // During navigation the location changes before the rendered thread params do.
  const routeId = useRouterState({
    select: (state) =>
      (state.isLoading && state.resolvedLocation ? state.resolvedLocation : state.location).state
        .splitGroupId,
  });
  const id = modalOpen ? getAppModalReturnSplitGroupId() : routeId;
  const current = shownTarget?.kind === "server" ? shownTarget.threadRef : null;
  const entry = useSplitStore(({ groups }) =>
    id ? groups.find((candidate) => candidate.id === id) : undefined,
  );
  const side = entry && current ? sideFor(entry, current) : null;
  const group = entry && side ? entry : null;
  const activeSide = side ?? "left";

  function open(next: SplitGroup, side?: SplitSide) {
    const selected = side ?? next.activeSide;
    useSplitStore.getState().activate(next.id, selected);
    void router.navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(next[selected]),
      state: { splitGroupId: next.id },
      replace: group?.id === next.id,
      resetScroll: false,
    });
  }

  function pair(added: ScopedThreadRef, selected: SplitSide) {
    if (!current || modalOpen || sameThread(current, added)) return;
    open(useSplitStore.getState().create(current, added, selected));
  }

  function focus(selected: SplitSide) {
    if (!group || modalOpen) return;
    // Pointer down and focus can both fire before the next route commits.
    const pending = router.latestLocation;
    if (
      pending.state.splitGroupId !== group.id ||
      isThreadRoutePathname(pending.pathname, group[selected])
    )
      return;
    open(group, selected);
  }

  function dissolve(target: SplitGroup, keep: SplitSide = activeSide) {
    if (target.id === group?.id && !modalOpen) void navigateSingle(router, target[keep]);
    useSplitStore.getState().remove(target.id);
  }

  function missing(ref: ScopedThreadRef) {
    forgetMissingSplitThread(router, ref);
  }

  return { group, activeSide, open, pair, focus, dissolve, missing };
}
