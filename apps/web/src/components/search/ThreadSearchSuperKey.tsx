import { useEffect } from "react";

import { dispatchCommandPalette } from "../../commandPaletteStore";
import { useBetterT3DeviceFeature } from "../../hooks/useBetterT3Feature";
import { listenForSuperKeyTap } from "../../threadSearchSuperKey";

/** Opens and closes the thread search when ⌘ and ⌃ are tapped together, while the switch is on. */
export function ThreadSearchSuperKey() {
  const enabled = useBetterT3DeviceFeature("chat.threadSearchKey");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Window key listeners are an external system; the switch adds or removes them.
  useEffect(() => {
    if (!enabled) return;
    return listenForSuperKeyTap(window, () =>
      dispatchCommandPalette({ _tag: "ToggleMode", mode: "threads" }),
    );
  }, [enabled]);
  return null;
}
