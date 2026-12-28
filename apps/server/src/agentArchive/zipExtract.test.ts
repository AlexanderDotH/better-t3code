// @effect-diagnostics nodeBuiltinImport:off - Fixtures are real archives on disk.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { chatZip, type ZipEntry } from "./testUtils/chatZip.ts";
import { extractZip, type ZipLimits } from "./zipExtract.ts";

const unpack = (archive: Uint8Array, limits?: Partial<ZipLimits>) =>
  Effect.gen(function* () {
    const root = yield* Effect.acquireRelease(
      Effect.sync(() => NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-zip-"))),
      (path) => Effect.sync(() => NodeFS.rmSync(path, { recursive: true, force: true })),
    );
    const archivePath = NodePath.join(root, "export.zip");
    const directory = NodePath.join(root, "files");
    NodeFS.writeFileSync(archivePath, archive);
    NodeFS.mkdirSync(directory);
    const result = yield* Effect.result(
      extractZip({
        archivePath,
        directory,
        onProgress: () => Effect.void,
        ...(limits === undefined ? {} : { limits }),
      }),
    );
    const files = NodeFS.readdirSync(directory).map((name) => ({
      name,
      contents: NodeFS.readFileSync(NodePath.join(directory, name), "utf8"),
    }));
    return { result, files, besides: NodeFS.readdirSync(root).sort() };
  });

const file = (name: string, rest: Partial<ZipEntry> = {}): ZipEntry => ({
  name,
  contents: "hello",
  ...rest,
});

it.effect("stores files under generated names and keeps theirs as data", () =>
  Effect.gen(function* () {
    const names = ["\u200eAusflu\u0308ge 🏔️.pdf", "Ordner/_chat.txt"];
    const { result, files } = yield* unpack(
      chatZip([
        file(names[0]!, { deflate: true, unflaggedName: true }),
        file("Ordner/", { contents: "", mode: 0o040755 }),
        file("__MACOSX/._x.pdf"),
        file(names[1]!, { contents: "chat" }),
      ]),
    );
    expect(result).toMatchObject({
      success: [
        {
          name: names[0],
          storedAs: "000001",
          sizeBytes: 5,
          sha256: NodeCrypto.hash("sha256", "hello", "hex"),
        },
        { name: names[1], storedAs: "000002" },
      ],
    });
    expect(files).toEqual([
      { name: "000001", contents: "hello" },
      { name: "000002", contents: "chat" },
    ]);
  }).pipe(Effect.scoped),
);

const good = chatZip([file("_chat.txt"), file("a.jpg", { deflate: true })]);

it.effect.each<readonly [string, Uint8Array, string, Partial<ZipLimits>?]>([
  ["a path out of the directory", chatZip([file("../../evil.txt")]), "unsafe name"],
  ["an absolute path", chatZip([file("/etc/evil.txt")]), "unsafe name"],
  ["a drive letter", chatZip([file("C:\\evil.txt")]), "unsafe name"],
  ["a link", chatZip([file("link", { mode: 0o120777 })]), "links"],
  ["a device", chatZip([file("device", { mode: 0o020666 })]), "unsafe name or type"],
  ["an encrypted file", chatZip([file("a", { encrypted: true })]), "password"],
  ["two files of one name", chatZip([file("a"), file("a")]), "same name"],
  ["too many files", chatZip([file("a"), file("b")]), "more than 1 files", { entries: 1 }],
  [
    "too much expansion",
    chatZip([file("a", { contents: "x".repeat(100), deflate: true })]),
    "expand too much",
    { expansionBytes: 9 },
  ],
  [
    "an implausible ratio",
    chatZip([file("a", { contents: new Uint8Array(20_000), deflate: true })]),
    "implausible size",
    { ratio: 100, ratioFromBytes: 10_000 },
  ],
  ["no ZIP file", Buffer.from("just text"), "not a complete ZIP file"],
  ["an archive cut short", good.subarray(0, good.length - 60), "not a complete ZIP file"],
  ["changed bytes", chatZip([file("a", { crc: 1 })]), "damaged"],
])("refuses %s", ([, archive, reason, limits]) =>
  Effect.gen(function* () {
    const { result, besides } = yield* unpack(archive, limits);
    expect(result).toMatchObject({ failure: { code: "unreadable" } });
    expect(result._tag === "Failure" ? result.failure.reason : "").toContain(reason);
    expect(besides).toEqual(["export.zip", "files"]);
  }).pipe(Effect.scoped),
);
