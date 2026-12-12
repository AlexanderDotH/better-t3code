/** The queries are usable keyword searches and cover at least one expected term. */
export function gradeThreadSearchPlan(
  queries: ReadonlyArray<string>,
  expectedTerms: ReadonlyArray<string>,
): boolean {
  const usable =
    queries.length >= 1 &&
    queries.length <= 6 &&
    queries.every((query) => query.trim().split(/\s+/).length <= 3);
  const lower = queries.map((query) => query.toLowerCase());
  return usable && expectedTerms.some((term) => lower.some((query) => query.includes(term)));
}

/** The expected candidate comes first, or nothing is returned when none fits. */
export function gradeThreadSearchRanking(
  ids: ReadonlyArray<string>,
  expectedFirst: string | null,
): boolean {
  return expectedFirst === null ? ids.length === 0 : ids[0] === expectedFirst;
}
