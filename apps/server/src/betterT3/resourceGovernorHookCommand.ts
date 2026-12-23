import * as Effect from "effect/Effect";
import { Command, Flag } from "effect/cli";

import { runCodexResourceGovernorHook } from "../resourceProtection/CodexResourceGovernorHook.ts";

export const resourceGovernorHookCommand = Command.make("resource-governor-hook", {
  nestingGuardOnly: Flag.Boolean("nesting-guard-only").pipe(Flag.withDefault(false)),
  leafWorker: Flag.Boolean("leaf-worker").pipe(Flag.withDefault(false)),
}).pipe(
  Command.unlisted,
  Command.withHandler((options) => Effect.promise(() => runCodexResourceGovernorHook(options))),
);
