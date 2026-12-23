import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { AnalyticsService } from "../telemetry/AnalyticsService.ts";

/** Better T3 Code sends no usage events. */
export const layer = Layer.succeed(
  AnalyticsService,
  AnalyticsService.of({
    record: Effect.fn("AnalyticsService.disabled.record")(() => Effect.succeed(false)),
    flush: Effect.void,
    recordOwners: Effect.fn("AnalyticsService.disabled.recordOwners")(() => Effect.void),
  }),
);
