import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import type * as DesktopClientSettings from "../settings/DesktopClientSettings.ts";

/** Whether the macOS main window is see-through, as the user's client settings ask. */
export const readMacosWindowTransparency = (
  clientSettings: DesktopClientSettings.DesktopClientSettings["Service"],
  platform: NodeJS.Platform,
): Effect.Effect<boolean> =>
  platform === "darwin"
    ? clientSettings.get.pipe(
        Effect.orElseSucceed(() => Option.none()),
        Effect.map(
          (settings) =>
            Option.getOrElse(settings, () => DEFAULT_CLIENT_SETTINGS).macosWindowTransparency,
        ),
      )
    : Effect.succeed(false);
