import type { CodexPersistentTurnBudget } from "@t3tools/shared/model";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

const decodeCatalog = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({ models: Schema.Array(Schema.Record(Schema.String, Schema.Unknown)) }),
  ),
);
const Seconds = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const decodePersistentModel = Schema.decodeUnknownOption(
  Schema.Struct({
    slug: Schema.NonEmptyString,
    model_messages: Schema.StructWithRest(
      Schema.Struct({
        persistent_instructions: Schema.optionalKey(Schema.NullOr(Schema.String)),
        persistent_turn_budget: Schema.StructWithRest(
          Schema.Struct({
            instructions: Schema.String,
            budget_seconds: Seconds.check(Schema.isGreaterThan(0)),
            refresh_interval_seconds: Schema.optionalKey(Schema.NullOr(Seconds)),
          }),
          [Schema.Record(Schema.String, Schema.Unknown)],
        ),
      }),
      [Schema.Record(Schema.String, Schema.Unknown)],
    ),
  }),
);

export function codexPersistentTurnBudgets(
  text: string,
): ReadonlyMap<string, CodexPersistentTurnBudget> {
  const result = new Map<string, CodexPersistentTurnBudget>();
  for (const value of Option.getOrUndefined(decodeCatalog(text))?.models ?? []) {
    const model = Option.getOrUndefined(decodePersistentModel(value));
    if (!model) continue;
    const budget = model.model_messages.persistent_turn_budget;
    result.set(model.slug, {
      budgetSeconds: budget.budget_seconds,
      renewalSeconds: budget.refresh_interval_seconds ?? 0,
    });
  }
  return result;
}

const hours = (seconds: number) => Math.round((seconds / 3_600) * 10) / 10;

/** Codex's catalog with one model's persistent-mode budget replaced, or undefined when it has none. */
function patchCodexPersistentCatalog(
  text: string,
  slug: string,
  override: Partial<CodexPersistentTurnBudget>,
): string | undefined {
  const catalog = Option.getOrUndefined(decodeCatalog(text));
  let patched = false;
  const models = catalog?.models.map((value) => {
    const model = value["slug"] === slug ? decodePersistentModel(value) : Option.none();
    if (Option.isNone(model)) return value;
    patched = true;
    const messages = model.value.model_messages;
    const budget = messages.persistent_turn_budget;
    const budgetSeconds = override.budgetSeconds ?? budget.budget_seconds;
    const renewalSeconds = override.renewalSeconds ?? budget.refresh_interval_seconds ?? 0;
    // The catalog's prompts spell out its own durations, which would contradict the new deadline.
    const renewal =
      renewalSeconds > 0 && renewalSeconds < budgetSeconds
        ? (sentence: string) =>
            sentence.replace(
              /every \d+ hours?/u,
              `every ${hours(renewalSeconds)} ${hours(renewalSeconds) === 1 ? "hour" : "hours"}`,
            )
        : () =>
            "The system-provided deadline is final and is not extended. Plan your work so that it is finished, verified, and reported before the deadline.";
    return {
      ...value,
      model_messages: {
        ...messages,
        ...(typeof messages.persistent_instructions === "string"
          ? {
              persistent_instructions: messages.persistent_instructions.replace(
                /The system-provided deadline refreshes every \d+ hours?[^\n]*/u,
                renewal,
              ),
            }
          : {}),
        persistent_turn_budget: {
          ...budget,
          instructions: budget.instructions.replace(
            /\d+-hour time budget/u,
            `${hours(budgetSeconds)}-hour time budget`,
          ),
          budget_seconds: budgetSeconds,
          refresh_interval_seconds: renewalSeconds,
        },
      },
    };
  });
  return patched ? JSON.stringify({ models }) : undefined;
}

/**
 * Codex takes its persistent-mode budget only from a model catalog, so a changed one needs a
 * catalog file of its own. Succeeds with that file's path, or undefined to run Codex's defaults.
 */
export const writeCodexPersistentCatalog = Effect.fn("writeCodexPersistentCatalog")(
  function* (input: {
    readonly codexHome: string;
    readonly directory: string;
    readonly instanceId: string;
    readonly model: string;
    readonly override: Partial<CodexPersistentTurnBudget>;
  }) {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const contents = patchCodexPersistentCatalog(
      yield* fileSystem.readFileString(path.join(input.codexHome, "models_cache.json")),
      input.model,
      input.override,
    );
    if (contents === undefined) {
      yield* Effect.logWarning("Codex's model catalog has no persistent-mode budget to change.", {
        model: input.model,
      });
      return undefined;
    }
    const name = [
      input.instanceId,
      input.model,
      input.override.budgetSeconds ?? "default",
      input.override.renewalSeconds ?? "default",
    ].join("-");
    const filePath = path.join(
      input.directory,
      `${name.replaceAll(/[^A-Za-z0-9._-]/gu, "_")}.json`,
    );
    yield* writeFileStringAtomically({ filePath, contents });
    return filePath;
  },
  Effect.catch((cause) =>
    Effect.logWarning("Could not apply the persistent-mode time budget.", { cause }).pipe(
      Effect.as(undefined),
    ),
  ),
);
