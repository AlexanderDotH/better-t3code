import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts";
import { msg } from "gt-i18n";
import type { ReactNode } from "react";

import { SettingReset } from "../features/settings/SettingReset.tsx";
import { useMessages } from "../i18n/messages.ts";

interface LabReset {
  readonly environmentId: string;
  readonly environmentLabel: string;
  readonly disabled: boolean;
  readonly onReset: () => void;
}

function BetterT3MachineBetaReset(
  props: LabReset & { readonly setting: keyof typeof DEFAULT_SERVER_SETTINGS },
) {
  const m = useMessages();
  const { setting } = props;
  return (
    <SettingReset
      label={m(
        setting === "threadGroupsEnabled"
          ? msg("Thread groups")
          : setting === "linkedEnvironmentsEnabled"
            ? msg("Linked environments")
            : msg("Fast worktree checkout"),
      )}
      scope={{ id: props.environmentId, environment: props.environmentLabel }}
      disabled={props.disabled}
      onReset={props.onReset}
    />
  );
}

/** A machine beta's switch, followed by "Reset to default" while it differs from the default. */
export function betterT3WithMachineBetaReset(
  row: ReactNode,
  reset: LabReset & {
    readonly setting: keyof typeof DEFAULT_SERVER_SETTINGS;
    readonly value: unknown;
  },
) {
  return (
    <>
      {row}
      {reset.value !== DEFAULT_SERVER_SETTINGS[reset.setting] ? (
        <BetterT3MachineBetaReset {...reset} />
      ) : null}
    </>
  );
}

export function BetterT3AgentFeedbackReset(props: LabReset & { readonly mode: string }) {
  const m = useMessages();
  return props.mode !== DEFAULT_SERVER_SETTINGS.agentFeedback.mode ? (
    <SettingReset
      label={m(msg("Beta: Agent feedback"))}
      scope={{ id: props.environmentId, environment: props.environmentLabel }}
      disabled={props.disabled}
      onReset={props.onReset}
    />
  ) : null;
}
