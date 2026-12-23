#!/usr/bin/env node
// Lists by name what the program offers and compares two such lists. After an upstream merge the
// tests of a lost feature are often lost with it, so green tests do not show the loss.
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { Command, Flag } from "effect/cli";

import {
  readMcpTools,
  readMigrations,
  readProgramNames,
  reasonOf,
  REFERENCE,
} from "./betterT3/programNames.ts";
import { type Entry, isSource, listFiles, scanSource } from "./betterT3/sourceScan.ts";

const Names = Schema.optionalKey(Schema.mutable(Schema.Array(Schema.String)));
const EntrySchema = Schema.Struct({
  at: Schema.optionalKey(Schema.String),
  value: Schema.optionalKey(Schema.String),
  items: Names,
  count: Schema.optionalKey(Schema.Number),
  uses: Schema.optionalKey(Schema.Number),
  readers: Names,
  pages: Names,
});
const Inventory = Schema.Struct({
  sections: Schema.Record(Schema.String, Schema.Record(Schema.String, EntrySchema)),
  /** Sections that could not be read, with the reason. */
  unreadable: Schema.Record(Schema.String, Schema.String),
});
type Inventory = typeof Inventory.Type;
type Sections = Inventory["sections"];
const InventoryJson = Schema.fromJsonString(Inventory);

export const readInventory = Effect.fn("forkInventory.readInventory")(function* (root: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const program = yield* readProgramNames(root);
  const files = yield* listFiles(root);
  const scan = yield* scanSource({
    root,
    files,
    wanted: new Set(
      program.readerNames.map(([, , wanted]) => wanted).concat([...program.capabilities]),
    ),
    capabilities: program.capabilities,
  });
  const sections: Record<string, Record<string, Entry>> = { ...scan.sections, ...program.sections };
  const unreadable = { ...program.unreadable };

  for (const [section, read] of [
    ["mcpTools", readMcpTools(root, scan.services)],
    ["migrations", readMigrations(root, sections.declarations ?? {})],
  ] as const) {
    const names = yield* Effect.result(read);
    if (names._tag === "Success") sections[section] = names.success;
    else unreadable[section] = reasonOf(names.failure.cause);
  }

  const addPlaces = (section: string, name: string, wanted: string, workspace = "") => {
    const entry = sections[section]?.[name];
    const found = scan.places.get(wanted);
    if (!entry || !found) return;
    for (const list of ["readers", "pages"] as const) {
      const places = [...found[list]].filter((place) => place.startsWith(workspace));
      if (places.length > 0) entry[list] = [...new Set([...(entry[list] ?? []), ...places])].sort();
    }
  };
  for (const [section, name, wanted] of program.readerNames) addPlaces(section, name, wanted);
  for (const name of program.capabilities) addPlaces("capabilities", name, name);
  for (const name of Object.keys(sections.desktopBridge ?? {})) {
    addPlaces("desktopBridge", name, name, "web ");
  }
  for (const name of Object.keys(sections.desktopSettings ?? {})) {
    addPlaces("desktopSettings", name, name, "desktop ");
  }
  // A phone app keeps its settings under its own workspace name.
  for (const name of Object.keys(sections.deviceSettings ?? {})) {
    const [workspace, field] = name.split(" ");
    addPlaces("deviceSettings", name, field!, `${workspace} `);
  }

  // Sounds, pictures, native modules, workflows and docs have no declarations to compare.
  sections.files = Object.fromEntries(files.filter((file) => !isSource(file)).map((f) => [f, {}]));
  for (const file of files.filter((name) => /(^|\/)package\.json$/.test(name))) {
    const text = yield* fs
      .readFileString(path.join(root, file))
      .pipe(Effect.orElseSucceed(() => "{}"));
    const { name = file, scripts = {} } = yield* decodePackage(text);
    for (const [script, command] of Object.entries(scripts)) {
      (sections.packageScripts ??= {})[`${name} ${script}`] = { value: command };
    }
  }
  return { sections, unreadable } satisfies Inventory;
});

const decodePackage = Schema.decodeEffect(
  Schema.fromJsonString(
    Schema.Struct({
      name: Schema.optional(Schema.String),
      scripts: Schema.optional(Schema.Record(Schema.String, Schema.String)),
    }),
  ),
);

const workspacesOf = (places: ReadonlyArray<string> = []) => [
  ...new Set(places.map((place) => place.split(" ")[0]!)),
];
const without = (list: ReadonlyArray<string> = [], other: ReadonlyArray<string> = []) => {
  const known = new Set(other);
  return list.filter((item) => !known.has(item));
};

/** The items of a schema with those of every schema it refers to. */
const expandItems = (
  sections: Sections,
  items: ReadonlyArray<string>,
  depth = 0,
): ReadonlySet<string> => {
  const all = new Set<string>();
  for (const item of items) {
    const [field, name] = item.split(REFERENCE);
    all.add(field!);
    if (name === undefined || depth > 3) continue;
    for (const inner of expandItems(sections, sections.wire?.[name]?.items ?? [], depth + 1)) {
      all.add(field + inner);
    }
  }
  return all;
};

/** `lost` fails the comparison, `check` is worth a look: a moved row, a default upstream changed. */
export interface Difference {
  readonly level: "lost" | "check";
  readonly section: string;
  readonly name: string;
  readonly what: string;
  /** The file it was in before. */
  readonly at?: string | undefined;
}

export const compare = (before: Sections, now: Sections): Array<Difference> => {
  const differences: Array<Difference> = [];
  for (const [section, entries] of Object.entries(before)) {
    for (const [name, was] of Object.entries(entries)) {
      const report = (level: Difference["level"], what: string) =>
        differences.push({ level, section, name, what, at: was.at });
      const is = now[section]?.[name];
      if (!is) {
        report("lost", "missing");
        continue;
      }
      if (was.value !== undefined && was.value !== is.value) {
        report("lost", `was ${was.value}, is ${is.value ?? "nothing"}`);
      }
      let items = without(was.items, is.items);
      if (items.length > 0 && (section === "wire" || section === "rpc")) {
        // A part that got a name of its own, or lost it, is still there.
        items = without([...expandItems(before, items)], [...expandItems(now, is.items ?? [])]);
      }
      if (items.length > 0) report("lost", `without ${items.join(", ")}`);
      if ((is.count ?? 0) < (was.count ?? 0)) {
        report("lost", `was there ${was.count} times, is there ${is.count ?? 0} times`);
      }
      if ((was.uses ?? 0) > 0 && (is.uses ?? 0) <= 0) report("lost", "nothing uses it any more");
      const unread = without(workspacesOf(was.readers), workspacesOf(is.readers));
      if (unread.length > 0) {
        report(
          "lost",
          `nothing acts on it any more in ${unread.join(", ")}, was ${without(was.readers, is.readers).join(", ")}`,
        );
      } else if ((is.readers?.length ?? 0) < (was.readers?.length ?? 0)) {
        report("check", `no longer read by ${without(was.readers, is.readers).join(", ")}`);
      }
      const hidden = without(workspacesOf(was.pages), workspacesOf(is.pages));
      if (hidden.length > 0)
        report("lost", `no settings page shows it any more in ${hidden.join(", ")}`);
      else if (without(was.pages, is.pages).length > 0) {
        report(
          "check",
          `no longer on ${without(was.pages, is.pages).join(", ")}, but on ${without(is.pages, was.pages).join(", ") || "the others"}`,
        );
      }
    }
  }
  return differences;
};

const same = (left: Entry, right: Entry) =>
  JSON.stringify({ ...left, at: "" }) === JSON.stringify({ ...right, at: "" });

/** The three-way merge of one list: what either side added stays, what either side removed goes. */
const mergeList = (
  base: ReadonlyArray<string> = [],
  fork: ReadonlyArray<string> = [],
  upstream: ReadonlyArray<string> = [],
) => {
  const removed = new Set([...without(base, fork), ...without(base, upstream)]);
  return [...new Set([...fork, ...upstream])].filter((item) => !removed.has(item));
};

/**
 * What a merge of fork and upstream has to offer, and what must not come back. A name only one side
 * changed counts the way that side has it. Where both changed a value, the fork's one is expected.
 */
export const expect = (base: Sections, fork: Sections, upstream: Sections) => {
  const expected: Record<string, Record<string, Entry>> = {};
  const removed: Array<readonly [section: string, name: string]> = [];
  const adopted: Array<readonly [section: string, name: string, was: string]> = [];
  for (const section of new Set([...Object.keys(fork), ...Object.keys(upstream)])) {
    const names = new Set([
      ...Object.keys(fork[section] ?? {}),
      ...Object.keys(upstream[section] ?? {}),
    ]);
    const entries: Record<string, Entry> = (expected[section] = {});
    for (const name of names) {
      const [was, ours, theirs] = [base, fork, upstream].map((side) => side[section]?.[name]);
      if (was && (!ours || !theirs)) {
        if (!ours) removed.push([section, name]);
        // Upstream removed it: only what the fork had added to it is still expected.
        else if (!same(was, ours)) {
          const items = without(ours.items, was.items);
          if (items.length > 0 && section !== "declarations") entries[name] = { items };
        }
        continue;
      }
      if (!ours || !theirs) {
        entries[name] = (ours ?? theirs)!;
        continue;
      }
      const merged: Entry = { at: ours.at ?? theirs.at ?? "" };
      const value = ours.value === was?.value ? theirs.value : ours.value;
      if (value !== undefined) merged.value = value;
      if (value !== ours.value) adopted.push([section, name, ours.value ?? "nothing"]);
      for (const list of ["items", "readers", "pages"] as const) {
        const merges = mergeList(was?.[list], ours[list], theirs[list]);
        if (merges.length > 0) merged[list] = merges;
      }
      for (const number of ["count", "uses"] as const) {
        const sum = (ours[number] ?? 0) + (theirs[number] ?? 0) - (was?.[number] ?? 0);
        if (sum > 0) merged[number] = sum;
      }
      entries[name] = merged;
    }
  }
  return { expected, removed, adopted };
};

const inventoryText = (inventory: Inventory) => {
  const lines = Object.entries(inventory.sections)
    .toSorted(([a], [b]) => (a < b ? -1 : 1))
    .map(([section, entries]) => {
      const rows = Object.entries(entries)
        .toSorted(([a], [b]) => (a < b ? -1 : 1))
        .map(([name, entry]) => `${JSON.stringify(name)}:${JSON.stringify(entry)}`);
      return `${JSON.stringify(section)}:{\n${rows.join(",\n")}\n}`;
    });
  return `{"unreadable":${JSON.stringify(inventory.unreadable)},"sections":{\n${lines.join(",\n")}\n}}\n`;
};

class InventoryError extends Schema.TaggedError<InventoryError>()("InventoryError", {
  message: Schema.String,
}) {}

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

const optionalFile = (name: string, description: string) =>
  Flag.File(name, { mustExist: true }).pipe(Flag.withDescription(description), Flag.optional);

const command = Command.make(
  "fork-inventory",
  {
    root: Flag.Directory("root", { mustExist: true }).pipe(
      Flag.withDescription("Checkout to read, with node_modules. Default: this one."),
      Flag.optional,
    ),
    from: optionalFile("from", "Compare this stored list instead of reading a checkout."),
    out: Flag.String("out").pipe(Flag.withDescription("Write the list here."), Flag.optional),
    compare: optionalFile("compare", "Stored list whose names must all still be there."),
    base: optionalFile("base", "Stored list of the last common commit."),
    upstream: optionalFile("upstream", "Stored list of upstream; needs --base."),
    accept: optionalFile(
      "accept",
      "Report of an earlier run with a reason in a seventh column: hides exactly those differences.",
    ),
    report: Flag.String("report").pipe(
      Flag.withDescription(
        "Write every difference here as TSV: level, section, name, origin, what, file.",
      ),
      Flag.optional,
    ),
    only: Flag.String("only").pipe(
      Flag.withDescription("Compare only sections matching this pattern."),
      Flag.optional,
    ),
  },
  Effect.fn("forkInventory.command")(function* (options) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const readStored = (file: string) =>
      fs.readFileString(file).pipe(Effect.flatMap(Schema.decodeEffect(InventoryJson)));
    const root = Option.getOrElse(options.root, () => path.join(import.meta.dirname, ".."));
    const now = yield* Option.match(options.from, {
      onNone: () => readInventory(root),
      onSome: readStored,
    });
    const out = Option.getOrUndefined(options.out);
    if (out !== undefined) yield* fs.writeFileString(out, inventoryText(now));
    const sizes = Object.entries(now.sections).map(
      ([name, entries]) => `${name} ${Object.keys(entries).length}`,
    );
    for (const [section, reason] of Object.entries(now.unreadable)) {
      yield* Console.error(`Could not read ${section}: ${reason}`);
    }
    const compareFile = Option.getOrUndefined(options.compare);
    if (compareFile === undefined) {
      if (out === undefined) yield* Console.log(inventoryText(now));
      else yield* Console.log(`${out}: ${sizes.join(", ")}`);
      return;
    }

    const before = yield* readStored(compareFile);
    const base = Option.isSome(options.base) ? yield* readStored(options.base.value) : undefined;
    const upstream = Option.isSome(options.upstream)
      ? yield* readStored(options.upstream.value)
      : undefined;
    const target =
      base && upstream
        ? expect(base.sections, before.sections, upstream.sections)
        : { expected: before.sections, removed: [], adopted: [] };
    const pattern = new RegExp(Option.getOrElse(options.only, () => ""));
    // By content, so another loss under an accepted name is reported again.
    const accepted = new Set(
      Option.isSome(options.accept)
        ? (yield* fs.readFileString(options.accept.value))
            .split("\n")
            .map((line) => line.split("\t"))
            .filter((cells) => cells[6]?.trim())
            .map(([, section, name, , what]) => `${section}\t${name}\t${what}`)
        : [],
    );
    const unreadable = Object.keys(now.unreadable).filter((name) => !(name in before.unreadable));
    const all: Array<Difference> = [
      ...unreadable.map((name) => ({
        level: "lost" as const,
        section: name,
        name: "*",
        what: "could not be read",
      })),
      ...compare(target.expected, now.sections).filter(
        ({ section }) => !unreadable.includes(section),
      ),
      ...target.removed
        .filter(([section, name]) => now.sections[section]?.[name] && section !== "declarations")
        .map(([section, name]) => ({
          level: "check" as const,
          section,
          name,
          what: "the fork had removed it, it came back",
        })),
      ...target.adopted.flatMap(([section, name, was]) => {
        const value = now.sections[section]?.[name]?.value;
        return value === undefined || value !== target.expected[section]?.[name]?.value
          ? []
          : [
              {
                level: "check" as const,
                section,
                name,
                what: `upstream changed it: was ${was}, is ${value}`,
              },
            ];
      }),
    ];
    const open = all.filter(
      ({ section, name, what }) =>
        pattern.test(section) && !accepted.has(`${section}\t${name}\t${oneLine(what)}`),
    );
    const originOf = ({ section, name }: Difference) =>
      base === undefined
        ? ""
        : base.sections[section]?.[name]
          ? "upstream"
          : before.sections[section]?.[name]
            ? "fork"
            : "new upstream";
    if (Option.isSome(options.report)) {
      yield* fs.writeFileString(
        options.report.value,
        [
          "level\tsection\tname\torigin\twhat\twas in",
          ...open.map((difference) =>
            [
              difference.level,
              difference.section,
              difference.name,
              originOf(difference),
              oneLine(difference.what),
              difference.at ?? "",
            ].join("\t"),
          ),
        ].join("\n") + "\n",
      );
    }
    const groups = Map.groupBy(open, ({ level, section }) => `${level}\t${section}`);
    for (const [key, differences] of [...groups].toSorted()) {
      const [level, section] = key.split("\t");
      yield* Console.log(
        `\n${level === "lost" ? "LOST" : "check"} ${section}: ${differences.length}`,
      );
      for (const difference of differences.slice(0, 25)) {
        const origin = originOf(difference);
        yield* Console.log(
          `  ${difference.name}${origin ? ` [${origin}]` : ""}: ${difference.what.slice(0, 220)}`,
        );
      }
      if (differences.length > 25)
        yield* Console.log(`  ... ${differences.length - 25} more, see --report`);
    }
    const lost = open.filter(({ level }) => level === "lost").length;
    yield* Console.log(
      `\n${lost} lost, ${open.length - lost} to check, ${all.length - open.length} accepted or left out.`,
    );
    if (lost > 0) return yield* new InventoryError({ message: `${lost} names are lost.` });
  }),
).pipe(
  Command.withDescription("List what the program offers and find what a merge lost."),
  Command.withExamples([
    { command: "node scripts/fork-inventory.ts --out fork.json", description: "This checkout" },
    {
      command: "node scripts/fork-inventory.ts --compare fork.json",
      description: "Fail when anything in fork.json is missing now",
    },
    {
      command:
        "node scripts/fork-inventory.ts --compare fork.json --base base.json --upstream upstream.json",
      description: "After a merge: expect what the fork and what upstream added or changed",
    },
  ]),
);

if (import.meta.main) {
  Command.run(command, { version: "0.0.0" }).pipe(
    Effect.provide(NodeServices.layer),
    NodeRuntime.runMain,
  );
}
