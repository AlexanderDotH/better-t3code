import type { ContextMenuItem } from "@t3tools/contracts";
import { msg } from "gt-react";

import type { MessageResolver } from "./messages";

export type BetterT3ThreadActionMenuId =
  | "hide-project"
  | "hide-thread"
  | "show-thread"
  | "split-left"
  | "split-right";

/** None of the fork's thread actions needs the operate scope: they change this device only. */
export const BETTER_T3_THREAD_ACTIONS: ReadonlyArray<BetterT3ThreadActionMenuId> = [
  "hide-project",
  "hide-thread",
  "show-thread",
  "split-left",
  "split-right",
];

export interface BetterT3ThreadMenuState {
  /** Listed before every other entry; the sidebar offers the split view there. */
  readonly leadingItems?: ReadonlyArray<ContextMenuItem<BetterT3ThreadActionMenuId>>;
  /** Names the project the sidebar can hide; only the sidebar's own menu offers it. */
  readonly hideProjectLabel?: string | null;
  /** Whether this device's sidebar hides the thread; unset leaves hiding out of the menu. */
  readonly isHidden?: boolean;
}

export function betterT3ThreadMenuItems(
  state: BetterT3ThreadMenuState | undefined,
  resolve: MessageResolver,
): ReadonlyArray<ContextMenuItem<BetterT3ThreadActionMenuId>> {
  return [
    ...(state?.isHidden === undefined
      ? []
      : [
          state.isHidden
            ? {
                id: "show-thread" as const,
                label: resolve(msg("Show chat in sidebar")),
                icon: "eye",
              }
            : { id: "hide-thread" as const, label: resolve(msg("Hide chat")), icon: "eye-off" },
        ]),
    ...(state?.hideProjectLabel
      ? [
          {
            id: "hide-project" as const,
            label: resolve(msg`Hide ${{ project: state.hideProjectLabel }} from sidebar`),
            icon: "eye-off",
          },
        ]
      : []),
  ];
}
