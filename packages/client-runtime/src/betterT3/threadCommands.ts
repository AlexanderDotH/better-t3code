import { type EnvironmentId, ORCHESTRATION_V2_WS_METHODS, type ThreadId } from "@t3tools/contracts";
import type * as SecureRandom from "effect/crypto/SecureRandom";
import type { Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  editThreadMessage,
  forkThread,
  retryThreadTurn,
  startThreadReply,
} from "../operations/commands.ts";
import {
  type AtomCommand,
  createEnvironmentCommand,
  createEnvironmentRpcCommand,
} from "../state/runtime.ts";

interface Target<Input> {
  readonly environmentId: EnvironmentId;
  readonly input: Input;
}

export function betterT3ThreadCommands<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | SecureRandom.SecureRandom | R, E>,
  /** Makes a command wait for the commands sent to the same thread before it. */
  inThreadOrder: <Input extends { readonly threadId: ThreadId }, A, CE>(
    command: AtomCommand<Target<Input>, A, CE>,
    threadOf: (input: Input) => ThreadId,
  ) => AtomCommand<Target<Input>, A, CE | E>,
) {
  const threadOf = (input: { readonly threadId: ThreadId }) => input.threadId;
  const retryTurn = createEnvironmentRpcCommand(runtime, {
    label: "environment-data:commands:thread:retry-turn",
    tag: ORCHESTRATION_V2_WS_METHODS.dispatchCommand,
    execute: retryThreadTurn,
  });
  return {
    fork: inThreadOrder(
      createEnvironmentCommand(runtime, {
        label: "environment-data:commands:thread:fork",
        execute: forkThread,
      }),
      threadOf,
    ),
    startReply: inThreadOrder(
      createEnvironmentCommand(runtime, {
        label: "environment-data:commands:thread:start-reply",
        execute: startThreadReply,
      }),
      threadOf,
    ),
    editMessage: inThreadOrder(
      createEnvironmentCommand(runtime, {
        label: "environment-data:commands:thread:edit-message",
        execute: editThreadMessage,
      }),
      threadOf,
    ),
    retryTurn: { ...retryTurn, ...inThreadOrder(retryTurn, threadOf) },
  };
}
