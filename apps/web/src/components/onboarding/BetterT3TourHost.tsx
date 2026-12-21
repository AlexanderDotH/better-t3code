import * as Schema from "effect/Schema";
import { lazy, Suspense, useState } from "react";

import { readLocalStorageValue, writeLocalStorageValue } from "../../hooks/useLocalStorage";

const TOUR_SEEN = "better-t3:feature-tour:v1";
const Tour = lazy(() => import("./BetterT3Tour"));

// Existing T3 Code profiles have already completed provider setup. The tour belongs to this client.
export function useBetterT3Tour(startOnLaunch = false) {
  const [open, setOpen] = useState(
    () => startOnLaunch && !readLocalStorageValue(TOUR_SEEN, false, Schema.Boolean),
  );
  return {
    open,
    show: () => setOpen(true),
    dialog: open ? (
      <Suspense fallback={null}>
        <Tour
          onDismiss={() => writeLocalStorageValue(TOUR_SEEN, true, false, Schema.Boolean)}
          onClosed={() => setOpen(false)}
        />
      </Suspense>
    ) : null,
  };
}
