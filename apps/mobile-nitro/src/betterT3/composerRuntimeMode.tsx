import {
  managedRuntimeModeDenial,
  type RuntimeMode,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { msg } from "gt-i18n";
import { View } from "nitro-ui-renderer";

import { RUNTIME_MODE_CHOICES, type useThreadPicks } from "../features/modelPicker/ModelPicker.tsx";
import type { ModelOption } from "../features/modelPicker/modelOptions.ts";
import { useMessages } from "../i18n/messages.ts";
import { setComposerRuntimeMode } from "../state/threads.ts";
import { Icon } from "../ui/Icon.tsx";
import { MenuOverlay } from "../ui/MenuButton.tsx";
import { useTheme } from "../ui/theme.ts";

type ThreadPicks = ReturnType<typeof useThreadPicks>;

export function availableBetterT3RuntimeModes(
  { config, current, runtimeMode }: Pick<ThreadPicks, "config" | "current" | "runtimeMode">,
  applied: ModelOption | null = current,
) {
  // Runtime applies at once, to the applied model, so a pick narrows the choices rather than
  // offering a mode the applied model lacks.
  const supportsRuntimeMode = (option: ModelOption | null, mode: RuntimeMode) =>
    option?.supportedRuntimeModes === undefined || option.supportedRuntimeModes.includes(mode);
  return RUNTIME_MODE_CHOICES.filter(
    (choice) =>
      supportsRuntimeMode(current, choice.mode) &&
      supportsRuntimeMode(applied, choice.mode) &&
      (managedRuntimeModeDenial(config?.managedPolicy, choice.mode) === undefined ||
        choice.mode === runtimeMode),
  );
}

const MODE_ICONS = {
  "approval-required": "lock",
  "auto-accept-edits": "checkmark.shield",
  auto: "exclamationmark.shield",
  "full-access": "lock.open",
} as const;

export function BetterT3RuntimeModeButton(props: {
  readonly threadRef: ScopedThreadRef;
  readonly picks: ThreadPicks;
  readonly enabled: boolean;
  readonly size: number;
}) {
  const theme = useTheme();
  const m = useMessages();
  const { runtimeMode } = props.picks;
  const choices = availableBetterT3RuntimeModes(props.picks);
  const title = m(msg({ context: "agent permission mode setting" })`Runtime`);
  const currentLabel = RUNTIME_MODE_CHOICES.find((choice) => choice.mode === runtimeMode)?.label;
  return (
    <View
      layout={{
        width: props.size,
        height: props.size,
        flexShrink: 0,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Icon
        name={MODE_ICONS[runtimeMode]}
        size={18}
        color={props.enabled ? theme.foreground : theme.iconMuted}
      />
      {props.enabled && choices.length > 0 ? (
        <MenuOverlay
          accessibilityTitle={currentLabel ? `${title} · ${m(currentLabel)}` : title}
          items={choices.map((choice) => ({
            id: choice.mode,
            title: m(choice.label),
            group: "",
            on: choice.mode === runtimeMode,
          }))}
          onSelect={(id) => {
            const choice = choices.find((entry) => entry.mode === id);
            if (choice && choice.mode !== runtimeMode) {
              setComposerRuntimeMode(props.threadRef, choice.mode);
            }
          }}
        />
      ) : null}
    </View>
  );
}
