const DIFF_COUNT_FORMAT = new Intl.NumberFormat();

export function formatDiffCount(count: number): string {
  return DIFF_COUNT_FORMAT.format(count);
}

/** Exact below a thousand, then 1.5K, 29K or 1.2M, so a one-line stat keeps a bounded width. */
export function formatShortDiffCount(count: number, locale?: string): string {
  if (count < 1000) return String(count);
  // A unit takes over where the one below would round up to 1000.
  if (count < 999_500) return `${formatScaled(count / 1e3, locale)}K`;
  if (count < 999_500_000) return `${formatScaled(count / 1e6, locale)}M`;
  return `${formatScaled(count / 1e9, locale)}B`;
}

function formatScaled(value: number, locale: string | undefined): string {
  return new Intl.NumberFormat(locale, {
    maximumFractionDigits: value < 9.95 ? 1 : 0,
    useGrouping: false,
  }).format(value);
}
