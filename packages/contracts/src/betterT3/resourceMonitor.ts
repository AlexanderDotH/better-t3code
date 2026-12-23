import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { NonNegativeInt, TrimmedNonEmptyString } from "../baseSchemas.ts";
import type * as Shared from "../resourceTelemetry.ts";

export const ResourceMonitorHostMemory = Schema.Struct({
  totalBytes: NonNegativeInt,
  availableBytes: NonNegativeInt,
  swapTotalBytes: NonNegativeInt,
  swapFreeBytes: NonNegativeInt,
});
export type ResourceMonitorHostMemory = typeof ResourceMonitorHostMemory.Type;

export const ResourceMonitorProcessControlOperation = Schema.Literals(["suspend", "resume"]);
export type ResourceMonitorProcessControlOperation =
  typeof ResourceMonitorProcessControlOperation.Type;

export const BetterT3ResourceMonitorCapabilityFields = {
  processSuspendResume: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
};

/** Takes the shared values as parameters because the monitor's own unions contain these messages. */
export const betterT3ResourceMonitorMessages = ({
  RESOURCE_MONITOR_PROTOCOL_VERSION,
  ResourceTelemetryProcessIdentity,
}: Pick<
  typeof Shared,
  "RESOURCE_MONITOR_PROTOCOL_VERSION" | "ResourceTelemetryProcessIdentity"
>) => {
  const ResourceMonitorSuspendProcessTreeCommand = Schema.Struct({
    version: Schema.Literal(RESOURCE_MONITOR_PROTOCOL_VERSION),
    type: Schema.Literal("suspendProcessTree"),
    requestId: TrimmedNonEmptyString,
    leaseId: TrimmedNonEmptyString,
    processes: Schema.NonEmptyArray(ResourceTelemetryProcessIdentity),
  });

  const ResourceMonitorResumeProcessTreeCommand = Schema.Struct({
    version: Schema.Literal(RESOURCE_MONITOR_PROTOCOL_VERSION),
    type: Schema.Literal("resumeProcessTree"),
    requestId: TrimmedNonEmptyString,
    leaseId: TrimmedNonEmptyString,
    processes: Schema.NonEmptyArray(ResourceTelemetryProcessIdentity),
  });

  const ResourceMonitorProcessControlCommand = Schema.Union([
    ResourceMonitorSuspendProcessTreeCommand,
    ResourceMonitorResumeProcessTreeCommand,
  ]);

  const ResourceMonitorProcessControlResultEvent = Schema.Struct({
    version: Schema.Literal(RESOURCE_MONITOR_PROTOCOL_VERSION),
    type: Schema.Literal("processControlResult"),
    requestId: TrimmedNonEmptyString,
    leaseId: TrimmedNonEmptyString,
    operation: ResourceMonitorProcessControlOperation,
    success: Schema.Boolean,
    /** True only when the sidecar still owns suspend increments for this lease. */
    resumeRequired: Schema.Boolean,
    error: Schema.optionalKey(Schema.String),
  });

  return {
    ResourceMonitorSuspendProcessTreeCommand,
    ResourceMonitorResumeProcessTreeCommand,
    ResourceMonitorProcessControlCommand,
    ResourceMonitorProcessControlResultEvent,
  };
};
