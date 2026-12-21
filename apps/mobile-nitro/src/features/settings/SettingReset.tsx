import { useAtomValue } from "@effect/atom-react";
import { msg } from "gt-i18n";
import { useLayoutEffect, useRef } from "react";
import { useMessages } from "../../i18n/messages.ts";
import { preferencesLoadedAtom, savePreferences } from "../../state/preferences.ts";
import { DEFAULT_PREFERENCES } from "../../state/preferences.logic.ts";
import { Button } from "../../ui/Button.tsx";
import { confirmAlert } from "../../ui/uikit.ts";

export function SettingReset(props: {
  readonly label: string;
  readonly showLabel?: boolean;
  readonly disabled?: boolean;
  readonly scope?: { readonly id: string; readonly environment: string };
  readonly onReset: () => void;
}) {
  const m = useMessages();
  const title = m(msg("Reset to default"));
  // A native dialog can outlive a page, a permission grant or the selected machine.
  const current = useRef<typeof props | null>(null);
  useLayoutEffect(() => {
    current.current = props;
    return () => {
      current.current = null;
    };
  });
  const reset = async () => {
    if (props.disabled) return;
    if (!props.scope) {
      props.onReset();
      return;
    }
    const confirmed = await confirmAlert({
      title: m(msg`Reset ${{ setting: props.label }} to default?`),
      message: m(msg`This changes settings for ${{ environment: props.scope.environment }}.`),
      confirmTitle: title,
    });
    const latest = current.current;
    if (
      confirmed &&
      latest?.scope &&
      !latest.disabled &&
      latest.scope.id === props.scope.id &&
      latest.label === props.label
    )
      latest.onReset();
  };
  return (
    <Button
      label={props.showLabel ? m(msg`Reset ${{ setting: props.label }} to default`) : title}
      tone="text"
      disabled={props.disabled === true}
      onPress={() => void reset()}
    />
  );
}

export function usePreferenceReset() {
  const ready = useAtomValue(preferencesLoadedAtom);
  return (key: keyof typeof DEFAULT_PREFERENCES, value: unknown, label: string) => {
    const initial = DEFAULT_PREFERENCES[key];
    return ready && value !== initial ? (
      <SettingReset
        showLabel={key === "lightThemeId" || key === "darkThemeId"}
        label={label}
        onReset={() => void savePreferences({ [key]: initial })}
      />
    ) : null;
  };
}
