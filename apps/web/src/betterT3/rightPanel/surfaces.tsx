import { msg } from "gt-react";
import { Bot, FolderSearch } from "lucide-react";

import { OnePasswordIcon } from "../../components/Icons";
import { observeActiveMarker } from "../../microMotionMarkers";
import type { MessageResolver } from "../messages";
import type { BetterT3RightPanelKind } from "./surfaceKinds";

/** The props that offer the fork's right panel surfaces: agents, project knowledge and the vault. */
export interface BetterT3RightPanelSurfaceProps {
  onAddAgents?: (() => void) | undefined;
  agentsAvailable?: boolean | undefined;
  onAddProjectKnowledge?: (() => void) | undefined;
  projectKnowledgeAvailable?: boolean | undefined;
  /** Absent where the environment's server has no 1Password integration. */
  onAddVault?: (() => void) | undefined;
}

type BetterT3SurfaceKind = BetterT3RightPanelKind;

const BETTER_T3_SURFACES = {
  agents: { label: msg("Agents"), icon: Bot, shortcut: "A" },
  "knowledge-graph": { label: msg("Project knowledge"), icon: FolderSearch, shortcut: "K" },
  vault: { label: msg("1Password"), icon: OnePasswordIcon, shortcut: "V" },
} as const;

const DISABLED_REASONS = {
  agents: msg("Agents are only available from a thread."),
  projectKnowledge: msg("Project knowledge is off, or this environment does not offer it yet."),
} as const;

const UNAVAILABLE_HINTS = {
  agents: msg("Available from a thread."),
  projectKnowledge: msg("Turn on Project knowledge in settings."),
} as const;

export function betterT3SurfaceTitle(
  surface: { readonly kind: BetterT3SurfaceKind },
  resolve: MessageResolver,
): string {
  return resolve(BETTER_T3_SURFACES[surface.kind].label);
}

export function BetterT3SurfaceIcon(props: { readonly kind: BetterT3SurfaceKind }) {
  const Icon = BETTER_T3_SURFACES[props.kind].icon;
  return <Icon className="size-3 shrink-0" />;
}

function vaultAction(props: BetterT3RightPanelSurfaceProps) {
  return props.onAddVault
    ? [
        {
          ...BETTER_T3_SURFACES.vault,
          available: true as const,
          disabledReason: undefined,
          onClick: props.onAddVault,
        },
      ]
    : [];
}

/** The fork's entries of the empty panel's launcher: `thread` follows Pull request, `vault` follows Device. */
export function betterT3EmptyStateSurfaceActions(
  props: BetterT3RightPanelSurfaceProps,
  messages: MessageResolver,
) {
  return {
    thread: [
      ...(props.onAddAgents
        ? [
            {
              ...BETTER_T3_SURFACES.agents,
              available: props.agentsAvailable !== false,
              disabledReason: messages(UNAVAILABLE_HINTS.agents),
              onClick: props.onAddAgents,
            },
          ]
        : []),
      ...(props.onAddProjectKnowledge
        ? [
            {
              ...BETTER_T3_SURFACES["knowledge-graph"],
              description: msg("Find where things live and keep notes about it."),
              available: props.projectKnowledgeAvailable === true,
              disabledReason: messages(UNAVAILABLE_HINTS.projectKnowledge),
              onClick: props.onAddProjectKnowledge,
            },
          ]
        : []),
    ],
    vault: vaultAction(props),
  };
}

/** The fork's entries of the "+" menu: `thread` follows Pull request, `vault` follows Device. */
export function betterT3AddSurfaceActions(
  props: BetterT3RightPanelSurfaceProps,
  messages: MessageResolver,
) {
  return {
    thread: [
      ...(props.onAddAgents
        ? [
            {
              ...BETTER_T3_SURFACES.agents,
              available: props.agentsAvailable !== false,
              disabledReason: messages(DISABLED_REASONS.agents),
              onClick: props.onAddAgents,
            },
          ]
        : []),
      ...(props.onAddProjectKnowledge
        ? [
            {
              ...BETTER_T3_SURFACES["knowledge-graph"],
              available: props.projectKnowledgeAvailable === true,
              disabledReason: messages(DISABLED_REASONS.projectKnowledge),
              onClick: props.onAddProjectKnowledge,
            },
          ]
        : []),
    ],
    vault: vaultAction(props),
  };
}

/** Slides the tab strip's marker to whichever tab becomes active. */
export function observeBetterT3ActiveTab(list: HTMLElement): () => void {
  return observeActiveMarker(list, "data-active-tab", (value) => value === "true");
}
