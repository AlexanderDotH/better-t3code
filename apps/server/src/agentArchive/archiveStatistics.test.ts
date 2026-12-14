import { expect, it } from "@effect/vitest";

import { makeStatistics } from "./archiveStatistics.ts";

it("measures replies only between people inside a conversation", () => {
  const statistics = makeStatistics();
  const say = (sentAt: string, person: string, text: string, mediaKind: string | null = null) =>
    statistics.add({ sentAt: `${sentAt}:00`, person, name: person, text, mediaKind });

  say("2026-03-02T10:00", "mira", "Are you up?");
  say("2026-03-02T10:05", "mira", "Breakfast at eight?");
  say("2026-03-02T10:15", "jonas", "Yes 🙂");
  say("2026-03-02T10:16", "mira", "", "audio");
  // Nearly a day later: Jonas opens a conversation, he does not take 23 hours to reply.
  say("2026-03-03T09:00", "jonas", "Morning");
  say("2026-03-03T09:30", "mira", "Good morning");

  const { people, activeDays, months } = statistics.result();
  expect(activeDays).toBe(2);
  expect(months).toEqual([
    { month: "2026-03", name: "mira", messages: 4 },
    { month: "2026-03", name: "jonas", messages: 2 },
  ]);
  expect(people).toMatchObject([
    { person: "mira", words: 8, audio: 1, started: 0, medianReplyMinutes: 15.5 },
    { person: "jonas", words: 2, audio: 0, started: 1, medianReplyMinutes: 10 },
  ]);
});
