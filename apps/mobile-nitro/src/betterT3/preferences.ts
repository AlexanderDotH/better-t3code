import * as Schema from "effect/Schema";

export const BetterT3PreferenceFields = {
  workspaceSidebarWidth: Schema.NullOr(Schema.Number),
  workspaceInspectorWidth: Schema.NullOr(Schema.Number),
  /** Picking a branch moves only the chat, into a worktree, instead of its shared checkout. */
  branchPicksOnlyThisChat: Schema.Boolean,
};

export const BETTER_T3_DEFAULT_PREFERENCES = {
  workspaceSidebarWidth: null,
  workspaceInspectorWidth: null,
  branchPicksOnlyThisChat: false,
};

export function decodeBetterT3Preferences(
  record: Record<string, unknown>,
  fieldOr: <A>(schema: Schema.Schema<A>, value: unknown, fallback: A) => A,
) {
  return {
    workspaceSidebarWidth: fieldOr(
      Schema.NullOr(Schema.Number),
      record.workspaceSidebarWidth,
      null,
    ),
    workspaceInspectorWidth: fieldOr(
      Schema.NullOr(Schema.Number),
      record.workspaceInspectorWidth,
      null,
    ),
    branchPicksOnlyThisChat: fieldOr(
      Schema.Boolean,
      record.branchPicksOnlyThisChat,
      BETTER_T3_DEFAULT_PREFERENCES.branchPicksOnlyThisChat,
    ),
  };
}
