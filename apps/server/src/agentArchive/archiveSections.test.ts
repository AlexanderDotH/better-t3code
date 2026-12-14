import { expect, it } from "@effect/vitest";

import { type PlanMessage, planSections } from "./archiveSections.ts";

/** `count` messages of `weight` characters, one every ten minutes from noon of 2026-`day`. */
const messages = (
  first: number,
  day: string,
  count: number,
  weight: number,
): ReadonlyArray<PlanMessage> =>
  Array.from({ length: count }, (_, index) => ({
    id: first + index,
    position: first + index,
    sentAt: `2026-${day}T${String(12 + Math.floor(index / 6)).padStart(2, "0")}:${index % 6}0:00`,
    weight,
    digest: `message-${first + index}`,
  }));

const keyed = (chat: ReadonlyArray<PlanMessage>) =>
  planSections(chat).map(({ id, hash }) => `${id} ${hash}`);

it("keeps every finished section when the export grows or starts later", () => {
  const monday = messages(0, "02-09", 40, 900);
  const thursday = messages(100, "02-12", 30, 900);
  const friday = messages(200, "02-13", 30, 900);
  const chat = [...monday, ...thursday, ...friday];
  const before = planSections(chat);

  // 90,000 characters in one week are cut where the chat was silent, not where the limit was hit.
  expect(before.map(({ id, fromAt }) => [id, fromAt.slice(0, 10)])).toEqual([
    ["w:2026-W07:0", "2026-02-09"],
    ["w:2026-W07:1", "2026-02-12"],
    ["w:2026-W07:2", "2026-02-13"],
  ]);
  const grown = [...chat, ...messages(300, "02-14", 5, 900), ...messages(400, "02-17", 50, 900)];
  expect(keyed(grown).slice(0, 2)).toEqual(keyed(chat).slice(0, 2));
  expect(keyed(grown)[2]).not.toBe(keyed(chat)[2]);

  const later = grown.filter(({ sentAt }) => sentAt >= "2026-02-16");
  expect(keyed(later)).toEqual(keyed(grown).slice(3));
});

it("lets quiet weeks share a section without moving it when the chat goes on", () => {
  const quiet = ["01-06", "01-13", "01-20", "01-27", "02-03"].flatMap((day, index) =>
    messages(index * 10, day, 3, 60),
  );
  const ids = planSections(quiet).map(({ id, messages: count }) => [id, count]);
  expect(ids.reduce((sum, [, count]) => sum + Number(count), 0)).toBe(15);
  expect(ids.length).toBeLessThan(5);

  const grown = [...quiet, ...messages(100, "02-10", 60, 900), ...messages(200, "02-17", 3, 60)];
  expect(keyed(grown).slice(0, ids.length)).toEqual(keyed(quiet));
});
