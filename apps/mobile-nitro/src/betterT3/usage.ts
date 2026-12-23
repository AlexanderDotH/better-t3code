import { mobileUsageColumns } from "@t3tools/shared/mobileUsage";

import { useScreenSize } from "../features/thread/embedWidth.ts";
import { DEFAULT_BASE_FONT_SIZE } from "../state/preferences.logic.ts";
import { useAppearanceTypography } from "../ui/fonts.ts";

export function useBetterT3UsageColumns(insets: {
  readonly left: number;
  readonly right: number;
}): number {
  const { width } = useScreenSize();
  const fontScale = useAppearanceTypography().appearance.baseFontSize / DEFAULT_BASE_FONT_SIZE;
  return mobileUsageColumns(width - insets.left - insets.right - 40, fontScale);
}

export function betterT3UsageRows<Cell>(
  cells: ReadonlyArray<Cell>,
  columns: number,
): ReadonlyArray<ReadonlyArray<Cell>> {
  return Array.from({ length: Math.ceil(cells.length / columns) }, (_, index) =>
    cells.slice(index * columns, (index + 1) * columns),
  );
}
