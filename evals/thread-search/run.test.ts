import { expect, it } from "vite-plus/test";
import { gradeThreadSearchPlan, gradeThreadSearchRanking } from "./grade.ts";

it.each([
  { queries: ["oauth redirect", "login loop"], passed: true },
  { queries: ["where did I fix the redirect loop"], passed: false },
  { queries: [], passed: false },
  { queries: ["anmeldung"], passed: false },
])("grades plan $queries", ({ queries, passed }) => {
  expect(gradeThreadSearchPlan(queries, ["oauth", "redirect"])).toBe(passed);
});

it.each([
  { ids: ["t2", "t1"], expectedFirst: "t2", passed: true },
  { ids: ["t1", "t2"], expectedFirst: "t2", passed: false },
  { ids: [], expectedFirst: null, passed: true },
  { ids: ["t1"], expectedFirst: null, passed: false },
])("grades ranking $ids", ({ ids, expectedFirst, passed }) => {
  expect(gradeThreadSearchRanking(ids, expectedFirst)).toBe(passed);
});
