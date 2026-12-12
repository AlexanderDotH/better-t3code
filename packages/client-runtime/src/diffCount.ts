const DIFF_COUNT_FORMAT = new Intl.NumberFormat();
const COMPACT_DIFF_COUNT_FORMAT = new Intl.NumberFormat(undefined, {
  notation: "compact",
  maximumFractionDigits: 1,
});

export function formatDiffCount(count: number): string {
  return DIFF_COUNT_FORMAT.format(count);
}

/** Exact up to six digits, compact beyond, so a one-line stat keeps a bounded width. */
export function formatShortDiffCount(count: number): string {
  return count < 1_000_000 ? formatDiffCount(count) : COMPACT_DIFF_COUNT_FORMAT.format(count);
}
