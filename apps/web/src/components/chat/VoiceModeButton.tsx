import { useGT } from "gt-react";
import { AudioLinesIcon } from "lucide-react";

import { ComposerControl } from "./ComposerControl";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

export function VoiceModeButton(props: {
  active: boolean;
  compact: boolean;
  disabled?: boolean;
  disabledReason?: string | null;
  shortcutLabel?: string | null;
  onToggle: () => void;
}) {
  const gt = useGT();
  const label = props.active ? gt`Stop voice mode` : gt`Start voice mode`;
  const tooltip =
    props.disabled && props.disabledReason
      ? props.disabledReason
      : props.shortcutLabel
        ? `${label} (${props.shortcutLabel})`
        : label;
  const control = {
    "data-footer-action": "voice",
    "aria-label": label,
    "aria-pressed": props.active,
    disabled: props.disabled,
    onPointerDown: (event: React.PointerEvent) => event.preventDefault(),
    onClick: props.onToggle,
  };
  if (props.compact && props.active) {
    return (
      <SharedTooltipTrigger
        label={tooltip}
        render={
          <ComposerControl
            {...control}
            className="h-8 min-w-17 gap-1 rounded-full px-1 text-xs sm:h-7 sm:min-w-16 sm:text-xs aria-pressed:bg-voice-recording/12 aria-pressed:text-destructive-foreground aria-pressed:hover:bg-voice-recording/20"
          />
        }
      >
        <span
          aria-hidden
          className="grid size-3.5 place-items-center rounded-full bg-voice-recording"
        >
          <span className="size-1.5 rounded-xs bg-white" />
        </span>
        {gt({ context: "button to stop voice mode" })`Stop`}
      </SharedTooltipTrigger>
    );
  }
  return (
    <SharedTooltipTrigger
      label={tooltip}
      render={
        <Button
          {...control}
          size="icon-sm"
          variant="ghost-muted"
          data-pressed={props.active ? "" : undefined}
        />
      }
    >
      {props.active ? (
        <span aria-hidden className="voice-mode-dot size-3.5 rounded-full" />
      ) : (
        <AudioLinesIcon />
      )}
    </SharedTooltipTrigger>
  );
}
