const GERMAN_MOBILE_TOKEN_SUFFIXES: Readonly<Record<string, string>> = {
  K: " Tsd.",
  M: " Mio.",
  B: " Mrd.",
  T: " Bio.",
};

/** German spells the units out; every other language keeps the letters of `formatTokens`. */
export const betterT3MobileTokens =
  (formatTokens: (value: number, locale?: string) => string) =>
  (value: number, locale?: string): string => {
    const text = formatTokens(value, locale);
    return locale?.split("-")[0] === "de"
      ? text.replace(/[KMBT]$/, (unit) => GERMAN_MOBILE_TOKEN_SUFFIXES[unit] ?? unit)
      : text;
  };
