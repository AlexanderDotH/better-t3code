import type { ProviderInstance } from "@t3tools/provider-core/server/driver";
import type * as Effect from "effect/Effect";

export type BetterT3Adapter = ProviderInstance["orchestrationAdapter"];
export type BetterT3OpenSessionInput = Parameters<BetterT3Adapter["openSession"]>[0];
export type BetterT3RuntimePolicy = BetterT3OpenSessionInput["runtimePolicy"];
export type BetterT3SessionRuntime = Effect.Success<ReturnType<BetterT3Adapter["openSession"]>>;
export type BetterT3TurnInput = Parameters<BetterT3SessionRuntime["startTurn"]>[0];
