import {
  MAX_ANIMATION_SPEED,
  MIN_ANIMATION_SPEED,
  type AnimationCategory,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useId, useState, type CSSProperties } from "react";

import { useInterfaceTranslator } from "../../hooks/useInterfaceTranslator";
import { getClientSettings, updateClientSettings } from "../../hooks/useSettings";
import { SettingResetButton } from "./settingsLayout";

export function AnimationSpeedControl(props: {
  category: AnimationCategory;
  disabled: boolean;
  label: string;
  speed: number;
}) {
  const gt = useGT();
  const translator = useInterfaceTranslator();
  const id = useId();
  const [draft, setDraft] = useState<number | null>(null);
  const speed = draft ?? props.speed;
  const formatted = `${translator.number(speed, { maximumFractionDigits: 1 })}×`;
  const ratio = (speed - MIN_ANIMATION_SPEED) / (MAX_ANIMATION_SPEED - MIN_ANIMATION_SPEED);
  const label = gt`Speed`;
  const accessibleName = `${props.label}, ${label}`;
  const commit = (next: number) => {
    setDraft(null);
    if (next === props.speed) return;
    void updateClientSettings({
      animationSpeeds: { ...getClientSettings().animationSpeeds, [props.category]: next },
    });
  };

  return (
    <div className="mx-auto flex w-full max-w-80 items-center gap-2 text-xs has-disabled:opacity-50">
      <label htmlFor={id} className="font-medium text-muted-foreground">
        {label}
      </label>
      <input
        id={id}
        aria-label={accessibleName}
        aria-valuetext={formatted}
        className="settings-slider min-w-0 flex-1"
        data-animation-speed={props.category}
        disabled={props.disabled}
        max={MAX_ANIMATION_SPEED}
        min={MIN_ANIMATION_SPEED}
        step={0.1}
        style={
          {
            "--settings-slider-progress": `${ratio * 100}%`,
            "--settings-slider-fill-offset": `${0.5 - ratio}rem`,
          } as CSSProperties
        }
        type="range"
        value={speed}
        onPointerDown={() => setDraft(props.speed)}
        onPointerCancel={() => setDraft(null)}
        onPointerUp={(event) => commit(event.currentTarget.valueAsNumber)}
        onChange={(event) => {
          const next = event.currentTarget.valueAsNumber;
          if (draft === null) commit(next);
          else setDraft(next);
        }}
      />
      <output
        className="w-11 rounded-md bg-muted py-1 text-center font-medium tabular-nums"
        htmlFor={id}
      >
        {formatted}
      </output>
      <div className="size-6">
        {props.speed !== 1 && (
          <SettingResetButton
            ariaLabel={translator.message("settings.common.resetAria", { label: accessibleName })}
            disabled={props.disabled}
            onClick={() => commit(1)}
          />
        )}
      </div>
    </div>
  );
}
