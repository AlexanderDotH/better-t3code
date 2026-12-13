import { useAtomValue } from "@effect/atom-react";
import type { TimestampFormat } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { requireNativeModule } from "expo";
import { useEffect, useMemo, useState } from "react";
import { AppState, Platform } from "react-native";
import { createMessageTimeFormatter } from "@t3tools/shared/messageTimestamp";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import { MOBILE_CLIENT_PREFERENCE_DEFAULTS } from "../../persistence/mobile-preferences";
import { mobilePreferencesAtom } from "../../state/preferences";

function systemUses24HourClock() {
  if (Platform.OS !== "android") return undefined;
  return requireNativeModule<{ is24HourFormat(): boolean }>("T3NativeControls").is24HourFormat();
}

const PREFERRED_24_HOUR_CLOCK = {
  locale: undefined,
  "12-hour": false,
  "24-hour": true,
} as const satisfies Record<TimestampFormat, boolean | undefined>;

/** The clock the timestamp preference asks for; undefined leaves it to the system and locale. */
export function usePreferred24HourClock(): boolean | undefined {
  return useAtomValue(
    mobilePreferencesAtom,
    (preferences) =>
      PREFERRED_24_HOUR_CLOCK[
        (AsyncResult.isSuccess(preferences) ? preferences.value.timestampFormat : undefined) ??
          MOBILE_CLIENT_PREFERENCE_DEFAULTS.timestampFormat
      ],
  );
}

export function useMessageTimeFormatter() {
  const locale = useFormattingLocale();
  const preferred = usePreferred24HourClock();
  const [systemIs24Hour, setSystemIs24Hour] = useState(systemUses24HourClock);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Refresh the native clock preference when Android returns to the foreground.
  useEffect(() => {
    if (Platform.OS !== "android") return;
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") setSystemIs24Hour(systemUses24HourClock());
    });
    return () => subscription.remove();
  }, []);
  const is24Hour = preferred ?? systemIs24Hour;
  return useMemo(() => createMessageTimeFormatter(is24Hour, locale), [is24Hour, locale]);
}
