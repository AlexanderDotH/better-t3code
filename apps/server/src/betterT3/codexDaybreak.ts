import type { ModelSelection } from "@t3tools/contracts";
import { getModelSelectionBooleanOptionValue } from "@t3tools/shared/model";
import type * as CodexSchema from "effect-codex-app-server/schema";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

class CodexDaybreakUnavailableError extends Schema.TaggedError<CodexDaybreakUnavailableError>()(
  "CodexDaybreakUnavailableError",
  { model: Schema.String },
) {
  override get message(): string {
    return `Daybreak support for model ${this.model} could not be confirmed. Turn off Daybreak or choose a model that offers it on this account.`;
  }
}

export const resolveCodexCyberAccessProgram = Effect.fn("resolveCodexCyberAccessProgram")(
  function* (
    modelSelection: ModelSelection,
    programs: CodexSchema.V2ModelListResponse__ModelAccessPrograms | null | undefined,
  ) {
    const enabled = getModelSelectionBooleanOptionValue(modelSelection, "daybreak");
    if (enabled === undefined) return undefined;
    if (!enabled) return programs?.cyber.includes("standard") ? "standard" : undefined;
    if (programs?.cyber.includes("daybreakBlue")) return "daybreakBlue";
    if (programs?.cyber.includes("daybreakRed")) return "daybreakRed";
    return yield* new CodexDaybreakUnavailableError({ model: modelSelection.model });
  },
);
