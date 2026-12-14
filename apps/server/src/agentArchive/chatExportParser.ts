import type { ArchiveMediaKind } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

/**
 * How each entry of an export starts, for example
 * `{day}.{month}.{year}, {hour}:{minute} - {sender}: {text}`. Never a pattern: a model may have written it.
 */
export const ChatExportFormat = Schema.Struct({
  template: Schema.String.check(Schema.isMaxLength(200)),
});
export type ChatExportFormat = typeof ChatExportFormat.Type;

type DateOrder = "dmy" | "mdy" | "ymd";

export interface ChatExportLayout {
  readonly platform: "android" | "ios" | "unknown";
  /** Matches up to the sender, with the groups a, b, c (the date in `order`), hour, minute, second and period. */
  readonly head: RegExp;
  /** Null when `head` alone decides. */
  readonly signature: string | null;
  readonly order: DateOrder;
  readonly senderEnd: string;
}

export interface ChatExportEntry {
  readonly line: number;
  /** `YYYY-MM-DDTHH:mm:ss`, without a zone. */
  readonly sentAt: string;
  /** Null for entries the chat app wrote itself. */
  readonly sender: string | null;
  readonly kind: "message" | "system";
  /** Without the attachment's name, its placeholder and invisible marks. */
  readonly text: string;
  readonly raw: string;
  readonly attachment: string | null;
  readonly omitted: ArchiveMediaKind | null;
  readonly edited: boolean;
  readonly deleted: boolean;
}

export interface ChatExportUnparsed {
  readonly line: number;
  readonly raw: string;
}

const MARK = "\\u200e\\u200f\\u202a-\\u202e\\u2066-\\u2069\\ufeff";
const MARKS = new RegExp(`[${MARK}]`, "g");
const SPACE = "[ \\t\\u00a0\\u202f]";
const PERIOD = "am|pm|a\\.?\\s?m\\.?|p\\.?\\s?m\\.?|vorm\\.?|nachm\\.?|vormittags|nachmittags";
const DATE = `(?<a>\\d{1,4})(?<separator>[./-])(?<b>\\d{1,2})\\k<separator>(?<c>\\d{1,4})`;
const TIME = `(?<hour>\\d{1,2})[:.](?<minute>\\d{2})(?:[:.](?<second>\\d{2}))?(?:${SPACE}*(?<period>${PERIOD}))?`;
const HEADS = {
  android: new RegExp(
    `^[${MARK}]*${DATE},?${SPACE}+${TIME}[${MARK}]*${SPACE}+[-\\u2013](?:${SPACE}|$)`,
    "i",
  ),
  ios: new RegExp(
    `^[${MARK}]*\\[${DATE},?${SPACE}+${TIME}[${MARK}]*${SPACE}*\\](?:${SPACE}|$)`,
    "i",
  ),
};

const stripMarks = (text: string) => text.replace(MARKS, "");
const plainSpaces = (text: string) => text.replace(/[  ]/g, " ");

/** File names compare equal whatever the composition of their umlauts and the invisible marks in them. */
export const comparableFileName = (name: string) => stripMarks(name).normalize("NFC").trim();

/** Two lines of one chat, exported on different phones, compare equal. */
const comparableText = (text: string) =>
  stripMarks(text).normalize("NFC").replace(/\s+/g, " ").trim();

const MIME_TYPES: Readonly<Record<string, readonly [ArchiveMediaKind, string]>> = {
  jpg: ["image", "image/jpeg"],
  jpeg: ["image", "image/jpeg"],
  png: ["image", "image/png"],
  gif: ["image", "image/gif"],
  heic: ["image", "image/heic"],
  heif: ["image", "image/heif"],
  webp: ["sticker", "image/webp"],
  was: ["sticker", "application/octet-stream"],
  mp4: ["video", "video/mp4"],
  m4v: ["video", "video/mp4"],
  mov: ["video", "video/quicktime"],
  "3gp": ["video", "video/3gpp"],
  webm: ["video", "video/webm"],
  mkv: ["video", "video/x-matroska"],
  avi: ["video", "video/x-msvideo"],
  opus: ["audio", "audio/ogg"],
  ogg: ["audio", "audio/ogg"],
  m4a: ["audio", "audio/mp4"],
  aac: ["audio", "audio/aac"],
  mp3: ["audio", "audio/mpeg"],
  wav: ["audio", "audio/wav"],
  amr: ["audio", "audio/amr"],
  flac: ["audio", "audio/flac"],
  vcf: ["contact", "text/vcard"],
  pdf: ["document", "application/pdf"],
  txt: ["document", "text/plain"],
  csv: ["document", "text/csv"],
  rtf: ["document", "application/rtf"],
  doc: ["document", "application/msword"],
  docx: ["document", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
  xls: ["document", "application/vnd.ms-excel"],
  xlsx: ["document", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
  ppt: ["document", "application/vnd.ms-powerpoint"],
  pptx: ["document", "application/vnd.openxmlformats-officedocument.presentationml.presentation"],
  odt: ["document", "application/vnd.oasis.opendocument.text"],
};

/** Types a browser would run, such as HTML and SVG, stay unnamed bytes. */
export const mediaTypeOf = (
  name: string,
): { readonly kind: ArchiveMediaKind; readonly mimeType: string } => {
  const extension = /\.([a-z0-9]+)$/i.exec(comparableFileName(name))?.[1]?.toLowerCase() ?? "";
  const [kind, mimeType] = Object.hasOwn(MIME_TYPES, extension)
    ? MIME_TYPES[extension]!
    : (["other", "application/octet-stream"] as const);
  // Android names photos sent as files IMG-…webp; everything else in WebP is a sticker.
  return { kind: kind === "sticker" && /^IMG-/i.test(name) ? "image" : kind, mimeType };
};

const OMITTED_KINDS: Readonly<Record<string, ArchiveMediaKind>> = {
  medien: "other",
  media: "other",
  bild: "image",
  foto: "image",
  image: "image",
  gif: "video",
  video: "video",
  videonotiz: "video",
  "video note": "video",
  audio: "audio",
  sticker: "sticker",
  dokument: "document",
  document: "document",
  kontaktkarte: "contact",
  "contact card": "contact",
};
const OMITTED_BRACKETS = /^<(Medien|Media) (?:ausgeschlossen|weggelassen|omitted)>$/i;
const OMITTED_WORDS =
  /^(Medien|Media|Bild|Foto|Image|GIF|Video|Videonotiz|Video note|Audio|Sticker|Dokument|Document|Kontaktkarte|Contact card) (?:weggelassen|ausgelassen|ausgeschlossen|omitted)$/i;
const ATTACHED_SUFFIX = /^(.+) \((?:Datei angehängt|file attached)\)$/i;
const ATTACHED_TAG = /<(?:Anhang|attached): ([^\n]+)>[ \t]*$/im;
const EDITED =
  /[\s\u200e]*<(?:Diese Nachricht wurde bearbeitet|This message was edited)\.?>[\s\u200e]*$/i;
const DELETED =
  /^(?:Diese Nachricht wurde gelöscht|Du hast diese Nachricht gelöscht|This message was deleted|You deleted this message)\.?$/i;
/** iOS files these under the chat's name, as if somebody had written them. */
const SYSTEM_TEXT =
  /Ende-zu-Ende-verschlüsselt|end-to-end encrypted|Sicherheitsnummer|security code|Nachricht (?:fixiert|angepinnt)|pinned a message|Gruppe (?:erstellt|verlassen)|(?:created|left)(?: this)? group|hinzugefügt|added|selbstlöschende Nachrichten|disappearing messages/i;
/** A renamed group quotes its name, which may hold the colon that otherwise ends a sender. */
const SYSTEM_SENDER = /(?:^|\s)(?:hat|hast|changed|created)\s.*["“„«]/i;

const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const pad = (value: number, length = 2) => String(value).padStart(length, "0");

const readTime = (
  groups: Readonly<Record<string, string | undefined>>,
  order: DateOrder,
): string | null => {
  const a = groups.a ?? "";
  const c = groups.c ?? "";
  const first = a.length > 2 ? "ymd" : order;
  const [yearText, month, day] =
    first === "ymd"
      ? [a, Number(groups.b), Number(c)]
      : first === "mdy"
        ? [c, Number(a), Number(groups.b)]
        : [c, Number(groups.b), Number(a)];
  if (yearText.length !== 2 && yearText.length !== 4) return null;
  const year = yearText.length === 2 ? 2000 + Number(yearText) : Number(yearText);
  if (!(month >= 1 && month <= 12 && day >= 1 && day <= DAYS_IN_MONTH[month - 1]!)) return null;
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  if (month === 2 && day === 29 && !leap) return null;
  let hour = Number(groups.hour);
  const period = groups.period?.toLowerCase();
  if (period !== undefined) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (period.startsWith("p") || period.startsWith("n") ? 12 : 0);
  }
  const minute = Number(groups.minute);
  const second = Number(groups.second ?? 0);
  if (hour > 23 || minute > 59 || second > 59) return null;
  return `${pad(year, 4)}-${pad(month)}-${pad(day)}T${pad(hour)}:${pad(minute)}:${pad(second)}`;
};

const TOKENS: Readonly<Record<string, string>> = {
  hour: "(?<hour>\\d{1,2})",
  minute: "(?<minute>\\d{2})",
  second: "(?<second>\\d{2})",
  ampm: `(?<period>${PERIOD})`,
};
const DATE_TOKENS: Readonly<Record<string, string>> = { day: "d", month: "m", year: "y" };

/** Null when the template lacks a part or could not tell two parts from each other. */
export function layoutFromFormat(format: ChatExportFormat): ChatExportLayout | null {
  const match = /^(?<head>.+)\{sender\}(?<senderEnd>[^{}]+)\{text\}\s*$/s.exec(format.template);
  const head = match?.groups?.head ?? "";
  const senderEnd = match?.groups?.senderEnd?.trim() ?? "";
  if (senderEnd === "") return null;
  const seen = new Set<string>();
  let order = "";
  let source = `^[${MARK}]*`;
  let previousWasToken = false;
  for (const part of head.split(/(\{[a-z]+\})/).filter((piece) => piece !== "")) {
    const token = /^\{([a-z]+)\}$/.exec(part)?.[1];
    if (token === undefined) {
      for (const piece of part.split(/(\s+)/).filter((text) => text !== "")) {
        source += /^\s+$/.test(piece)
          ? `${SPACE}+`
          : piece.replace(/[\\^$.*+?()[\]{}|/-]/g, "\\$&");
      }
      previousWasToken = false;
      continue;
    }
    if (seen.has(token) || previousWasToken) return null;
    seen.add(token);
    previousWasToken = true;
    const datePart = Object.hasOwn(DATE_TOKENS, token) ? DATE_TOKENS[token] : undefined;
    if (datePart !== undefined) {
      source += `(?<${"abc"[order.length]}>\\d{1,4})`;
      order += datePart;
    } else if (Object.hasOwn(TOKENS, token)) {
      source += TOKENS[token];
    } else return null;
  }
  if (order !== "dmy" && order !== "mdy" && order !== "ymd") return null;
  if (!seen.has("hour") || !seen.has("minute") || previousWasToken) return null;
  return {
    platform: head.includes("[") ? "ios" : / [-–] ?$/.test(head) ? "android" : "unknown",
    head: new RegExp(source, "i"),
    signature: null,
    order,
    senderEnd,
  };
}

/** Tells an entry from a message line that only starts with a date, such as `12.05.2026, 18:30 - Dinner`. */
const signatureOf = (groups: Readonly<Record<string, string | undefined>>) =>
  [
    groups.separator,
    (groups.a ?? "").length > 2 ? "year first" : (groups.c ?? "").length,
    groups.second === undefined,
    groups.period === undefined,
  ].join("|");

/** Reads the whole export once, because `1/2/26` only shows its order by some later date. */
export function makeLayoutScanner() {
  const styles = new Map<
    string,
    {
      readonly platform: "android" | "ios";
      readonly signature: string;
      readonly groups: Readonly<Record<string, string | undefined>>;
      count: number;
      dayFirst: number;
      monthFirst: number;
    }
  >();
  return {
    push: (line: string) => {
      for (const platform of ["android", "ios"] as const) {
        const groups = HEADS[platform].exec(line)?.groups;
        if (groups === undefined) continue;
        const signature = signatureOf(groups);
        const key = `${platform}|${signature}`;
        const style = styles.get(key) ?? {
          platform,
          signature,
          groups,
          count: 0,
          dayFirst: 0,
          monthFirst: 0,
        };
        styles.set(key, style);
        style.count += 1;
        if (Number(groups.a) > 12) style.dayFirst += 1;
        if (Number(groups.b) > 12) style.monthFirst += 1;
        return;
      }
    },
    finish: (): ChatExportLayout | null => {
      const style = [...styles.values()].sort((left, right) => right.count - left.count)[0];
      if (style === undefined) return null;
      const monthFirst =
        style.groups.separator !== "." &&
        (style.monthFirst === style.dayFirst
          ? style.groups.period !== undefined
          : style.monthFirst > style.dayFirst);
      return {
        platform: style.platform,
        head: HEADS[style.platform],
        signature: style.signature,
        order: monthFirst ? "mdy" : "dmy",
        senderEnd: ":",
      };
    },
  };
}

const splitSender = (layout: ChatExportLayout, body: string) => {
  const end = layout.senderEnd;
  const firstLineEnd = body.indexOf("\n");
  const limit = firstLineEnd === -1 ? body.length : firstLineEnd;
  for (let at = body.indexOf(end); at > 0 && at < limit; at = body.indexOf(end, at + 1)) {
    const after = body[at + end.length];
    if (after !== undefined && !/\s/.test(after)) continue;
    const sender = plainSpaces(stripMarks(body.slice(0, at)))
      .normalize("NFC")
      .trim();
    if (sender === "" || SYSTEM_SENDER.test(sender)) return null;
    return { sender, text: body.slice(at + end.length) };
  }
  return null;
};

/** Takes the attachment or its placeholder out of a message; what is left is the caption. */
const readMedia = (marked: string): Pick<ChatExportEntry, "text" | "attachment" | "omitted"> => {
  const text = stripMarks(marked).trim();
  const [firstLine = "", ...rest] = text.split("\n");
  const below = rest.join("\n").trim();
  const suffix = ATTACHED_SUFFIX.exec(firstLine.trim());
  if (suffix !== null) return { text: below, attachment: suffix[1]!.trim(), omitted: null };
  const tag = ATTACHED_TAG.exec(text);
  if (tag !== null) {
    const caption = text.slice(0, tag.index) + text.slice(tag.index + tag[0].length);
    return { text: caption.trim(), attachment: tag[1]!.trim(), omitted: null };
  }
  const kindOf = (word: string) => OMITTED_KINDS[word.toLowerCase()] ?? "other";
  const bracketed = OMITTED_BRACKETS.exec(firstLine.trim());
  if (bracketed !== null) return { text: below, attachment: null, omitted: kindOf(bracketed[1]!) };
  const whole = OMITTED_WORDS.exec(text);
  if (whole !== null) return { text: "", attachment: null, omitted: kindOf(whole[1]!) };
  // iOS puts the placeholder behind the caption and starts it with an invisible mark.
  const at = marked.lastIndexOf("\u200e");
  const last = at === -1 ? null : OMITTED_WORDS.exec(marked.slice(at + 1).trim());
  if (last !== null) {
    return {
      text: stripMarks(marked.slice(0, at)).trim(),
      attachment: null,
      omitted: kindOf(last[1]!),
    };
  }
  return { text, attachment: null, omitted: null };
};

const readEntry = (
  layout: ChatExportLayout,
  line: number,
  sentAt: string,
  head: string,
  lines: ReadonlyArray<string>,
): ChatExportEntry => {
  const raw = lines.join("\n");
  const body = raw.slice(head.length);
  const split = splitSender(layout, body);
  const written = split?.text ?? body;
  const entry = { line, sentAt, raw };
  const plain = stripMarks(written).trim();
  const system = (): ChatExportEntry => ({
    ...entry,
    sender: null,
    kind: "system",
    text: plain,
    attachment: null,
    omitted: null,
    edited: false,
    deleted: false,
  });
  if (split === null) return system();
  const edited = EDITED.test(written);
  const media = readMedia(written.replace(EDITED, ""));
  const isMedia = media.attachment !== null || media.omitted !== null;
  if (
    layout.platform !== "android" &&
    !isMedia &&
    /^\s*\u200e/.test(written) &&
    SYSTEM_TEXT.test(plain)
  ) {
    return system();
  }
  return {
    ...entry,
    ...media,
    sender: split.sender,
    kind: "message",
    // Without an attachment the mark stays readable; only comparing and searching ignore it.
    text: isMedia ? media.text : plain,
    edited,
    deleted: DELETED.test(media.text),
  };
};

/** Takes the export line by line; lines that belong to no entry come out as `unparsed`. */
export function makeChatExportParser(
  layout: ChatExportLayout | null,
  sink: {
    readonly entry: (entry: ChatExportEntry) => void;
    readonly unparsed: (lines: ChatExportUnparsed) => void;
  },
) {
  let lineNumber = 0;
  let open: { line: number; sentAt: string | null; head: string; lines: string[] } | null = null;
  const flush = () => {
    if (open === null) return;
    const { line, sentAt, head, lines } = open;
    open = null;
    if (sentAt !== null) sink.entry(readEntry(layout!, line, sentAt, head, lines));
    else if (stripMarks(lines.join("")).trim() !== "") {
      sink.unparsed({ line, raw: lines.join("\n") });
    }
  };
  return {
    push: (line: string) => {
      lineNumber += 1;
      const match = layout?.head.exec(line) ?? null;
      if (
        match !== null &&
        (layout!.signature === null || signatureOf(match.groups ?? {}) === layout!.signature)
      ) {
        flush();
        open = {
          line: lineNumber,
          sentAt: readTime(match.groups ?? {}, layout!.order),
          head: match[0],
          lines: [line],
        };
      } else if (open !== null) open.lines.push(line);
      else open = { line: lineNumber, sentAt: null, head: "", lines: [line] };
    },
    finish: flush,
  };
}

export interface EntryIdentity {
  readonly entry: Pick<
    ChatExportEntry,
    "sentAt" | "kind" | "sender" | "text" | "deleted" | "attachment"
  >;
  readonly person: string | null;
  readonly mediaId: string | null;
}

/** Minute precision and no platform wording, so an iOS and an Android export of one chat match. */
export const entryIdentityParts = ({ entry, person, mediaId }: EntryIdentity) =>
  [
    entry.sentAt.slice(0, 16),
    person ?? entry.sender ?? "",
    entry.kind,
    entry.deleted ? "<deleted>" : comparableText(entry.text.replace(EDITED, "")),
    mediaId ?? (entry.attachment === null ? "" : comparableFileName(entry.attachment)),
  ] as const;

/** The text worth searching: without the mark that only says the message was edited. */
export const searchableText = (text: string) => text.replace(EDITED, "");

const SHAPE_LINES = 40;
const SHAPE_LINE_CHARS = 120;

/** What a line looks like, without what it says: digits as 9, letters and every other sign as x. */
export const exportShape = (lines: ReadonlyArray<string>) =>
  lines
    .slice(0, SHAPE_LINES)
    .map((line) =>
      plainSpaces(stripMarks(line))
        .slice(0, SHAPE_LINE_CHARS)
        .replace(/\p{N}/gu, "9")
        .replace(/[^\x20-\x7e]|[a-z]/giu, "x"),
    )
    .join("\n");
