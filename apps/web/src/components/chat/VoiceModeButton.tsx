import { useGT } from "gt-react";
import { AudioLinesIcon } from "lucide-react";

import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

export function VoiceModeButton(props: {
  active: boolean;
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
  return (
    <SharedTooltipTrigger
      label={tooltip}
      render={
        <Button
          type="button"
          size="icon-sm"
          variant="ghost-muted"
          aria-label={label}
          aria-pressed={props.active}
          data-pressed={props.active ? "" : undefined}
          disabled={props.disabled}
          onPointerDown={(event) => event.preventDefault()}
          onClick={() => {
            if (!props.disabled) props.onToggle();
          }}
        >
          {props.active ? (
            // A small sibling of the orb above the composer, so the two read as one control.
            <span aria-hidden className="voice-mode-dot size-3.5 rounded-full" />
          ) : (
            <AudioLinesIcon />
          )}
        </Button>
      }
    />
  );
}
