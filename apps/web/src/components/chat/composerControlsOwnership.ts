/** Each shortcut belongs to one visible control, including when blocks move into overflow. */
export function resolveComposerControlsOwnership(input: {
  readonly layout?: "current" | "classic" | undefined;
  /** Permissions hide while the mode is the default, or while the new-thread strip names it. */
  readonly matchesDefault: boolean;
  readonly collapsed: boolean;
  readonly compact?: boolean;
  readonly hasContextWindowControl?: boolean;
  readonly hasTraitsControl?: boolean;
  /** How many trailing blocks the width measurement moved into the overflow menu. */
  readonly measuredHiddenBlockCount: number;
}) {
  const classic = input.layout === "classic";
  const accessDisplay =
    !classic && input.matchesDefault
      ? ("hidden" as const)
      : input.collapsed
        ? ("icon" as const)
        : ("label" as const);
  const showModeBlock = accessDisplay !== "hidden";
  const modeHidden = showModeBlock && (input.compact || input.measuredHiddenBlockCount > 0);
  const hiddenBlockIds = modeHidden ? (["mode"] as const) : ([] as const);
  const overflowShowsPermissions = modeHidden;
  return {
    accessDisplay,
    showModeBlock,
    overflowShowsPermissions,
    hiddenBlockCount: hiddenBlockIds.length,
    hiddenBlockIds,
    /** Without a visible chip, the model picker answers composer.mode. */
    pickerOwnsModeShortcut: !classic && (accessDisplay === "hidden" || modeHidden),
  };
}
