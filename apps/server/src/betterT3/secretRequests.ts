import {
  CommandId,
  type OrchestrationV2SecretRequestConfirm,
  type OrchestrationV2ThreadProjection,
  type ProviderInstanceId,
  type SecretRequestAnswerInput,
  SecretRequestError,
  type ThreadId,
  TurnItemId,
} from "@t3tools/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import type { McpThreadInvocationScope } from "../mcp/McpInvocationContext.ts";
import { stableCommandId, stablePart } from "../mcp/stableIds.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";

const ASK_POLL_INTERVAL_MS = 500;
const DEFAULT_ASK_TIMEOUT_MS = 10 * 60 * 1_000;
const MAX_ASK_TIMEOUT_MS = 60 * 60 * 1_000;
const encodeUnknownJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

type AskStatus = "saved" | "declined" | "cancelled" | "timed_out";

/**
 * Shows a card in the calling agent's thread and waits for the user. The card closes as
 * cancelled when this call times out, fails or is interrupted. For a `confirm` card, `saved`
 * means approved.
 */
export type Ask = (input: {
  readonly scope: McpThreadInvocationScope;
  /** Namespaces turn-item and command ids; "secret" keeps request_secret's ids. */
  readonly operation: "secret" | "vault";
  readonly clientRequestId?: string | undefined;
  readonly label: string;
  readonly reason: string;
  readonly placeholder?: string | undefined;
  readonly delivery?: "file" | undefined;
  readonly confirm?: OrchestrationV2SecretRequestConfirm | undefined;
  /** Default 10 minutes, at most 60. */
  readonly timeoutMs?: number | undefined;
}) => Effect.Effect<
  { readonly status: AskStatus; readonly threadId: ThreadId; readonly turnItemId: TurnItemId },
  SecretRequestError
>;

type Answer = (input: SecretRequestAnswerInput) => Effect.Effect<void, SecretRequestError>;

const askingRun = (
  projection: Pick<OrchestrationV2ThreadProjection, "runs">,
  providerInstanceId: ProviderInstanceId,
) => {
  const run = ThreadManagementService.latestActiveRun(projection);
  return run !== undefined &&
    run.rootNodeId !== null &&
    run.providerInstanceId === providerInstanceId
    ? { runId: run.id, nodeId: run.rootNodeId }
    : undefined;
};

export const make = Effect.fn("BetterT3SecretRequests.make")(function* (
  threadManagement: ThreadManagementService.ThreadManagementService["Service"],
  sign: (text: string) => Effect.Effect<string>,
) {
  const random = yield* SecureRandom.SecureRandom;
  const readCards = <K extends "runs" | "turnItems">(
    threadId: ThreadId,
    records: ReadonlyArray<K>,
  ) =>
    threadManagement.getThreadRecords(threadId, records, {
      turnItemTypes: ["secret_request"],
      messageRoles: [],
    });

  const ask: Ask = Effect.fn("SecretRequests.ask")(function* (input) {
    const threadId = input.scope.thread.threadId;
    yield* Effect.annotateCurrentSpan({
      "orchestration_v2.thread_id": threadId,
      "secret_request.operation": input.operation,
    });
    const run = askingRun(
      yield* threadManagement
        .getThreadRecords(threadId, ["runs"], { turnItemTypes: [], messageRoles: [] })
        .pipe(Effect.mapError((cause) => new SecretRequestError({ reason: "load_failed", cause }))),
      input.scope.thread.providerInstanceId,
    );
    if (run === undefined) return yield* new SecretRequestError({ reason: "no_active_run" });
    const clientRequestId = input.clientRequestId ?? (yield* random.uuidV4());
    // Vault approvals authorize the exact confirmation shown in this run, not a reused request id.
    const key =
      input.operation === "secret"
        ? clientRequestId
        : yield* sign(
            encodeUnknownJson([
              "vault-approval",
              run.runId,
              run.nodeId,
              clientRequestId,
              input.label,
              input.reason,
              input.confirm,
            ]),
          );
    const itemKey = input.operation === "secret" ? key : `vault:${key}`;
    const turnItemId = TurnItemId.make(
      `turn-item:secret-request:${stablePart(threadId)}:${stablePart(itemKey)}`,
    );
    const dispatchRecord = (secretStatus: "pending" | "cancelled") =>
      threadManagement.dispatch({
        type: "secret_request.record",
        commandId: stableCommandId({
          scope: input.scope,
          requestKey: key,
          operation: `${input.operation}-${secretStatus}`,
        }),
        threadId,
        runId: run.runId,
        nodeId: run.nodeId,
        turnItemId,
        label: input.label,
        reason: input.reason,
        ...(input.placeholder === undefined ? {} : { placeholder: input.placeholder }),
        ...(input.delivery === undefined ? {} : { delivery: input.delivery }),
        ...(input.confirm === undefined ? {} : { confirm: input.confirm }),
        secretStatus,
      });
    const record = (secretStatus: "pending" | "cancelled") =>
      dispatchRecord(secretStatus).pipe(
        Effect.mapError((cause) => new SecretRequestError({ reason: "record_failed", cause })),
      );
    // Only this call can hand the agent its answer, so the card must not outlive it: a timeout,
    // a failed wait or an aborted call closes it as cancelled.
    const closeCard = dispatchRecord("cancelled").pipe(
      Effect.catch((error) =>
        Effect.logWarning("Could not close a secret request card", { error: error.message }),
      ),
    );

    const answered = yield* Effect.acquireUseRelease(
      record("pending"),
      () =>
        Effect.gen(function* () {
          while (true) {
            const projection = yield* readCards(threadId, ["runs", "turnItems"]).pipe(
              Effect.mapError((cause) => new SecretRequestError({ reason: "load_failed", cause })),
            );
            const current = projection.runs.find((candidate) => candidate.id === run.runId);
            if (
              current === undefined ||
              ThreadManagementService.isTerminalRunStatus(current.status) ||
              current.rootNodeId !== run.nodeId
            ) {
              yield* record("cancelled");
              return "cancelled" as const;
            }
            const item = projection.turnItems.find((candidate) => candidate.id === turnItemId);
            if (item?.type === "secret_request" && item.secretStatus !== "pending") {
              return item.secretStatus;
            }
            yield* Effect.sleep(Duration.millis(ASK_POLL_INTERVAL_MS));
          }
        }).pipe(
          Effect.timeoutOption(
            Duration.millis(
              Math.min(input.timeoutMs ?? DEFAULT_ASK_TIMEOUT_MS, MAX_ASK_TIMEOUT_MS),
            ),
          ),
        ),
      (_, exit) => (Exit.isSuccess(exit) && Option.isSome(exit.value) ? Effect.void : closeCard),
    );
    // An answer recorded just before the close still counts.
    const status: AskStatus = Option.isSome(answered)
      ? answered.value
      : yield* readCards(threadId, ["turnItems"]).pipe(
          Effect.map((records) => {
            const item = records.turnItems.find((candidate) => candidate.id === turnItemId);
            return item?.type === "secret_request" &&
              (item.secretStatus === "saved" || item.secretStatus === "declined")
              ? item.secretStatus
              : ("timed_out" as const);
          }),
          Effect.orElseSucceed(() => "timed_out" as const),
        );
    yield* Effect.annotateCurrentSpan({ "secret_request.status": status });
    return { status, threadId, turnItemId };
  });

  const answerLock = yield* Semaphore.make(1);

  /** Answers a card with `confirm`, which holds no secret. `answerSecret` gets every other card. */
  const answer = (answerSecret: Answer): Answer =>
    Effect.fn("SecretRequests.answerCard")(function* (input) {
      const records = yield* readCards(input.threadId, ["runs", "turnItems"]).pipe(
        Effect.mapError((cause) => new SecretRequestError({ reason: "load_failed", cause })),
      );
      const item = records.turnItems.find((candidate) => candidate.id === input.turnItemId);
      if (
        item?.type !== "secret_request" ||
        item.runId === null ||
        item.nodeId === null ||
        item.secretStatus !== "pending"
      ) {
        return yield* answerSecret(input);
      }
      const run = records.runs.find((candidate) => candidate.id === item.runId);
      if (
        run === undefined ||
        ThreadManagementService.isTerminalRunStatus(run.status) ||
        run.rootNodeId !== item.nodeId
      ) {
        return yield* new SecretRequestError({ reason: "agent_stopped" });
      }
      if (
        input.answer.type !== "decline" &&
        (item.confirm !== undefined) !== (input.answer.type === "approve")
      ) {
        return yield* new SecretRequestError({ reason: "answer_mismatch" });
      }
      if (item.confirm === undefined) return yield* answerSecret(input);

      const secretStatus = input.answer.type === "decline" ? "declined" : "saved";
      yield* threadManagement
        .dispatch({
          type: "secret_request.record",
          commandId: CommandId.make(`secret-request:${item.id}:${secretStatus}`),
          threadId: input.threadId,
          runId: item.runId,
          nodeId: item.nodeId,
          turnItemId: item.id,
          label: item.label,
          reason: item.reason,
          ...(item.url === undefined ? {} : { url: item.url }),
          ...(item.placeholder === undefined ? {} : { placeholder: item.placeholder }),
          ...(item.delivery === undefined ? {} : { delivery: item.delivery }),
          ...(item.fields === undefined ? {} : { fields: item.fields }),
          confirm: item.confirm,
          secretStatus,
        })
        .pipe(
          Effect.mapError((cause) => new SecretRequestError({ reason: "record_failed", cause })),
        );
      if (input.answer.type === "decline") return;
      // The wait may have closed the card, then no one is left to act on the approval.
      const recorded = yield* readCards(input.threadId, ["turnItems"]).pipe(
        Effect.mapError((cause) => new SecretRequestError({ reason: "record_failed", cause })),
      );
      const card = recorded.turnItems.find((candidate) => candidate.id === item.id);
      if (card?.type === "secret_request" && card.secretStatus !== "saved") {
        return yield* new SecretRequestError({ reason: "agent_stopped" });
      }
    }, answerLock.withPermits(1));

  return { ask, answer };
});
