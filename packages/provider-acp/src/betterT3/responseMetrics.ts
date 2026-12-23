import * as DateTime from "effect/DateTime";

export const betterT3ResponseMetrics = (turn: {
  readonly startedAt: DateTime.Utc;
  readonly firstTokenAt?: DateTime.Utc;
}) =>
  turn.firstTokenAt === undefined
    ? {}
    : {
        responseMetrics: {
          timeToFirstTokenMs: Math.max(
            0,
            DateTime.toEpochMillis(turn.firstTokenAt) - DateTime.toEpochMillis(turn.startedAt),
          ),
        },
      };
