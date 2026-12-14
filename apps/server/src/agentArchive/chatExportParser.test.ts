import { expect, it } from "@effect/vitest";

import {
  type ChatExportEntry,
  type ChatExportFormat,
  comparableFileName,
  entryIdentityParts,
  exportShape,
  layoutFromFormat,
  makeChatExportParser,
  makeLayoutScanner,
  mediaTypeOf,
} from "./chatExportParser.ts";

const parse = (text: string, format?: ChatExportFormat) => {
  const lines = text.split("\n");
  const scanner = makeLayoutScanner();
  for (const line of lines) scanner.push(line);
  const entries: ChatExportEntry[] = [];
  const unparsed: string[] = [];
  const parser = makeChatExportParser(
    format === undefined ? scanner.finish() : layoutFromFormat(format),
    {
      entry: (entry) => entries.push(entry),
      unparsed: ({ raw }) => unparsed.push(raw),
    },
  );
  for (const line of lines) parser.push(line);
  parser.finish();
  return { entries, unparsed };
};

const LRM = "\u200e";

const ANDROID = `02.01.26, 09:05 - Nachrichten und Anrufe sind Ende-zu-Ende-verschlüsselt.
02.01.26, 09:06 - Mara Beispiel: Guten Morgen: alles gut?
zweite Zeile

03.01.2026, 10:00 - ab hier wieder Text
02.01.26, 09:07 - Timo Muster: ${LRM}IMG-20260102-WA0001.jpg (Datei angehängt)
Der Blick: heute früh
02.01.26, 09:08 - Timo Muster: <Medien ausgeschlossen>
02.01.26, 09:09 - Mara Beispiel: Bis gleich <Diese Nachricht wurde bearbeitet.>
02.01.26, 09:10 - Mara Beispiel: Diese Nachricht wurde gelöscht.
02.01.26, 09:11 - Timo Muster: 
02.01.26, 09:12 - ${LRM}Mara Beispiel hat eine Nachricht fixiert.
32.01.26, 09:13 - Timo Muster: diesen Tag gibt es nicht`;

const IOS = `\ufeff[02.01.26, 09:05:11] Wandergruppe: ${LRM}Nachrichten und Anrufe sind Ende-zu-Ende-verschlüsselt.
[02.01.26, 09:06:40] Mara Beispiel: Guten Morgen: alles gut?
zweite Zeile

03.01.2026, 10:00 - ab hier wieder Text
${LRM}[02.01.26, 09:07:02] Timo Muster: Der Blick: heute früh ${LRM}<Anhang: 00000003-PHOTO-2026-01-02-09-07-02.jpg>
[02.01.26, 09:08:15] Timo Muster: ${LRM}Bild weggelassen
[02.01.26, 09:09:59] Mara Beispiel: Bis gleich ${LRM}<Diese Nachricht wurde bearbeitet.>
[02.01.26, 09:10:30] Mara Beispiel: ${LRM}Du hast diese Nachricht gelöscht.
`;

it("reads Android and iOS exports of one chat as the same entries", () => {
  const android = parse(ANDROID);
  expect(android.unparsed).toEqual(["32.01.26, 09:13 - Timo Muster: diesen Tag gibt es nicht"]);
  expect(android.entries.map(({ line: _, raw: __, ...entry }) => entry)).toMatchObject([
    { kind: "system", sender: null, sentAt: "2026-01-02T09:05:00" },
    {
      kind: "message",
      sender: "Mara Beispiel",
      text: "Guten Morgen: alles gut?\nzweite Zeile\n\n03.01.2026, 10:00 - ab hier wieder Text",
    },
    { attachment: "IMG-20260102-WA0001.jpg", text: "Der Blick: heute früh" },
    { omitted: "other", text: "" },
    { edited: true, text: "Bis gleich <Diese Nachricht wurde bearbeitet.>" },
    { deleted: true },
    { sender: "Timo Muster", text: "", attachment: null },
    { kind: "system", sender: null, text: "Mara Beispiel hat eine Nachricht fixiert." },
  ]);
  expect(android.entries[2]!.raw).toBe(ANDROID.split("\n").slice(5, 7).join("\n"));

  const ios = parse(IOS);
  expect(ios.unparsed).toEqual([]);
  expect(ios.entries).toHaveLength(6);
  expect(ios.entries[0]).toMatchObject({ kind: "system", sender: null });
  expect(ios.entries[2]).toMatchObject({
    sentAt: "2026-01-02T09:07:02",
    attachment: "00000003-PHOTO-2026-01-02-09-07-02.jpg",
    text: "Der Blick: heute früh",
  });
  expect(ios.entries[3]).toMatchObject({ omitted: "image", text: "" });

  const identities = (entries: ReadonlyArray<ChatExportEntry>) =>
    entries
      .slice(0, 6)
      .map((entry) =>
        entryIdentityParts({ entry, person: null, mediaId: entry.attachment && "same-bytes" }),
      );
  expect(identities(ios.entries)).toEqual(identities(android.entries));
});

it.each([
  ["four-digit years", "02.01.2026, 09:05 - Mara: a", "2026-01-02T09:05:00"],
  ["midnight on a 12-hour clock", "1/13/26, 12:05\u202fAM - Mara: a", "2026-01-13T00:05:00"],
  ["afternoon, month first", "1/2/26, 9:05\u202fPM - Mara: a", "2026-01-02T21:05:00"],
  ["German day periods", "02.01.26, 9:05 nachm. - Mara: a", "2026-01-02T21:05:00"],
  [
    "day first, shown by a later line",
    "1/2/26, 09:05 - Mara: a\n13/2/26, 09:05 - Mara: b",
    "2026-02-01T09:05:00",
  ],
  ["brackets and seconds", "[2.1.26, 9:05:07] \u202aMara\u202c: a", "2026-01-02T09:05:07"],
])("reads %s", (_, text, sentAt) => {
  expect(parse(text).entries[0]).toMatchObject({ sentAt, sender: "Mara", text: "a" });
});

it("reads an unknown layout with a template, and refuses an incomplete one", () => {
  const text = "2026|01|02 um 09.05 Uhr > Mara = a = b\nzweite Zeile";
  expect(parse(text).entries).toEqual([]);
  const template = "{year}|{month}|{day} um {hour}.{minute} Uhr > {sender} = {text}";
  expect(parse(text, { template }).entries).toMatchObject([
    { sentAt: "2026-01-02T09:05:00", sender: "Mara", text: "a = b\nzweite Zeile" },
  ]);
  for (const bad of [
    "{day}.{month}.{year} {sender}: {text}",
    "{hour}{minute} {sender}: {text}",
    ".*",
  ]) {
    expect(layoutFromFormat({ template: bad })).toBeNull();
  }
});

it("shows a model the shape of the lines and none of their words", () => {
  expect(exportShape(["[02.01.26, 9:05] Märä ❤️: Straße 7, 𝒂"])).toBe(
    "[99.99.99, 9:99] xxxx xx: xxxxxx 9, x",
  );
});

it("compares file names without invisible marks, in one composition", () => {
  expect(comparableFileName(`${LRM}Ausflu\u0308ge 🏔️.pdf`)).toBe("Ausflüge 🏔️.pdf");
  expect(mediaTypeOf("Seite.HTML")).toEqual({
    kind: "other",
    mimeType: "application/octet-stream",
  });
});
