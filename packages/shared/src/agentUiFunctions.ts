// @effect-diagnostics globalDate:off -- Documents format dates in the viewer's zone via Intl.
import { defineFunction } from "@openuidev/lang-core";
import * as z from "zod";

// Pure, synchronous helpers documents call as `@Name(...)`, next to OpenUI's built-ins
// (@Count, @Sum, @Filter, @Sort, @Each, ...). Bad arguments, a throw or a bad result give null.

const anyList = z.array(z.any());
const text = z.any();
const str = (value: unknown) => (value === null || value === undefined ? "" : String(value));

function readPath(value: unknown, path: string): unknown {
  let current = value;
  for (const key of path.split(".")) {
    if (current === null || typeof current !== "object") return null;
    current = (current as Record<string, unknown>)[key];
  }
  return current ?? null;
}

function toDate(value: string | number): Date | null {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

const DATE_STYLES = {
  date: { dateStyle: "medium" },
  time: { timeStyle: "short" },
  datetime: { dateStyle: "medium", timeStyle: "short" },
} as const satisfies Record<string, Intl.DateTimeFormatOptions>;

export const AGENT_UI_FUNCTIONS = [
  defineFunction({
    name: "FormatNumber",
    description: "Number with thousands separators and fixed decimals",
    params: z.object({ value: z.number(), decimals: z.number().optional() }),
    returns: z.string(),
    fn: ({ value, decimals }) =>
      value.toLocaleString(undefined, {
        minimumFractionDigits: decimals ?? 0,
        maximumFractionDigits: decimals ?? 2,
      }),
  }),
  defineFunction({
    name: "Percent",
    description: "part / total * 100, rounded; 0 when total is 0",
    params: z.object({ part: z.number(), total: z.number(), decimals: z.number().optional() }),
    returns: z.number(),
    fn: ({ part, total, decimals }) => {
      if (total === 0) return 0;
      const factor = 10 ** (decimals ?? 0);
      return Math.round((part / total) * 100 * factor) / factor;
    },
  }),
  defineFunction({
    name: "FormatBytes",
    description: "Byte count as B, KB, MB or GB",
    params: z.object({ bytes: z.number() }),
    returns: z.string(),
    fn: ({ bytes }) => {
      const units = ["B", "KB", "MB", "GB", "TB"];
      let value = Math.abs(bytes);
      let unit = 0;
      while (value >= 1024 && unit < units.length - 1) {
        value /= 1024;
        unit += 1;
      }
      const sign = bytes < 0 ? "-" : "";
      return `${sign}${unit === 0 ? value : value.toFixed(value < 10 ? 1 : 0)} ${units[unit]}`;
    },
  }),
  defineFunction({
    name: "FormatDuration",
    description: "Milliseconds as m:ss or h:mm:ss",
    params: z.object({ milliseconds: z.number() }),
    returns: z.string(),
    fn: ({ milliseconds }) => {
      const seconds = Math.max(0, Math.round(milliseconds / 1000));
      const pad = (value: number) => String(value).padStart(2, "0");
      const hours = Math.floor(seconds / 3600);
      const minutes = Math.floor(seconds / 60) % 60;
      const rest = pad(seconds % 60);
      return hours > 0 ? `${hours}:${pad(minutes)}:${rest}` : `${minutes}:${rest}`;
    },
  }),
  defineFunction({
    name: "FormatDate",
    description: 'ISO date or epoch ms as "date" (default), "time", "datetime" or "iso"',
    params: z.object({
      value: z.union([z.string(), z.number()]),
      style: z.enum(["date", "time", "datetime", "iso"]).optional(),
    }),
    returns: z.string(),
    fn: ({ value, style }) => {
      const date = toDate(value);
      if (date === null) return "";
      if (style === "iso") return date.toISOString();
      return date.toLocaleString(undefined, DATE_STYLES[style ?? "date"]);
    },
  }),
  defineFunction({
    name: "DaysBetween",
    description: "Whole days from the first date to the second",
    params: z.object({
      from: z.union([z.string(), z.number()]),
      to: z.union([z.string(), z.number()]),
    }),
    returns: z.number(),
    fn: ({ from, to }) => {
      const start = toDate(from);
      const end = toDate(to);
      return start && end ? Math.round((end.getTime() - start.getTime()) / 86_400_000) : 0;
    },
  }),
  defineFunction({
    name: "Search",
    description:
      "Items where any of the fields (all fields when omitted) contains query, ignoring case",
    params: z.object({ array: anyList, query: text, fields: z.array(z.string()).optional() }),
    returns: anyList,
    fn: ({ array, query, fields }) => {
      const needle = str(query).trim().toLowerCase();
      if (needle === "") return array;
      return array.filter((item) => {
        const values =
          item !== null && typeof item === "object"
            ? fields
              ? fields.map((field) => readPath(item, field))
              : Object.values(item)
            : [item];
        return values.some((value) => str(value).toLowerCase().includes(needle));
      });
    },
  }),
  defineFunction({
    name: "Take",
    description: "The first count items",
    params: z.object({ array: anyList, count: z.number() }),
    returns: anyList,
    fn: ({ array, count }) => array.slice(0, Math.max(0, count)),
  }),
  defineFunction({
    name: "Unique",
    description: "Items without repeats",
    params: z.object({ array: anyList }),
    returns: anyList,
    fn: ({ array }) => {
      const seen = new Set<string>();
      return array.filter((item) => {
        const key = JSON.stringify(item);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    },
  }),
  defineFunction({
    name: "GroupCount",
    description: "[{key, count}] per distinct value of field, most frequent first",
    params: z.object({ array: anyList, field: z.string() }),
    returns: anyList,
    fn: ({ array, field }) => {
      const counts = new Map<string, number>();
      for (const item of array) {
        const key = str(readPath(item, field));
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
      return [...counts]
        .map(([key, count]) => ({ key, count }))
        .sort((left, right) => right.count - left.count);
    },
  }),
  defineFunction({
    name: "Pick",
    description: 'Field of an object by dot path, e.g. @Pick(row, "owner.name")',
    params: z.object({ value: z.any(), path: z.string() }),
    returns: z.any(),
    fn: ({ value, path }) => readPath(value, path),
  }),
  defineFunction({
    name: "Entries",
    description: "[{key, value}] of an object",
    params: z.object({ value: z.record(z.string(), z.any()) }),
    returns: anyList,
    fn: ({ value }) => Object.entries(value).map(([key, entry]) => ({ key, value: entry })),
  }),
  defineFunction({
    name: "Default",
    description: "value, or fallback when value is null or empty",
    // Required, a missing value would give null before `fn` can answer with the fallback.
    params: z.object({ value: z.any().optional(), fallback: z.any().optional() }),
    returns: z.any(),
    fn: ({ value, fallback }) =>
      value === null || value === undefined || value === "" ? fallback : value,
  }),
  defineFunction({
    name: "Number",
    description: "Text as a number; 0 when it is not one",
    params: z.object({ value: text }),
    returns: z.number(),
    fn: ({ value }) => {
      const number = Number(str(value).replace(/,/g, ""));
      return Number.isFinite(number) ? number : 0;
    },
  }),
  defineFunction({
    name: "Contains",
    description: "Whether text contains part (ignoring case), or a list contains part",
    params: z.object({ value: z.any(), part: z.any() }),
    returns: z.boolean(),
    fn: ({ value, part }) =>
      Array.isArray(value)
        ? value.some((item) => item === part)
        : str(value).toLowerCase().includes(str(part).toLowerCase()),
  }),
  defineFunction({
    name: "Length",
    description: "Characters in text",
    params: z.object({ value: text }),
    returns: z.number(),
    fn: ({ value }) => str(value).length,
  }),
  defineFunction({
    name: "Lower",
    description: "Lowercase text",
    params: z.object({ value: text }),
    returns: z.string(),
    fn: ({ value }) => str(value).toLowerCase(),
  }),
  defineFunction({
    name: "Upper",
    description: "Uppercase text",
    params: z.object({ value: text }),
    returns: z.string(),
    fn: ({ value }) => str(value).toUpperCase(),
  }),
  defineFunction({
    name: "Trim",
    description: "Text without surrounding spaces",
    params: z.object({ value: text }),
    returns: z.string(),
    fn: ({ value }) => str(value).trim(),
  }),
  defineFunction({
    name: "Replace",
    description: "Text with every find replaced (plain text, not a pattern)",
    params: z.object({ value: text, find: z.string(), replacement: z.string() }),
    returns: z.string(),
    fn: ({ value, find, replacement }) =>
      find === "" ? str(value) : str(value).split(find).join(replacement),
  }),
  defineFunction({
    name: "Split",
    description: "Text split at separator, parts trimmed, empty parts dropped",
    params: z.object({ value: text, separator: z.string() }),
    returns: z.array(z.string()),
    fn: ({ value, separator }) =>
      str(value)
        .split(separator)
        .map((part) => part.trim())
        .filter((part) => part !== ""),
  }),
  defineFunction({
    name: "Join",
    description: 'Items as text with separator (default ", ")',
    params: z.object({ array: anyList, separator: z.string().optional() }),
    returns: z.string(),
    fn: ({ array, separator }) => array.map(str).join(separator ?? ", "),
  }),
  defineFunction({
    name: "ParseJson",
    description: "Value parsed from JSON text; null when invalid",
    params: z.object({ value: z.string() }),
    returns: z.any(),
    fn: ({ value }) => {
      try {
        return JSON.parse(value) as unknown;
      } catch {
        return null;
      }
    },
  }),
  defineFunction({
    name: "Json",
    description: "Value as indented JSON text",
    params: z.object({ value: z.any() }),
    returns: z.string(),
    fn: ({ value }) => JSON.stringify(value ?? null, null, 2),
  }),
];
