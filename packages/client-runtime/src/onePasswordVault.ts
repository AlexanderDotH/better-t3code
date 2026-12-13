import {
  OnePasswordVaultAccountSetting,
  type OnePasswordItem,
  type OnePasswordItemField,
  type OnePasswordItemSummary,
  type OnePasswordVaultSearchResult,
  type OnePasswordVaultStatus,
} from "@t3tools/contracts";
import { isPublicFaviconHost } from "@t3tools/shared/hostClassification";
import type { InterfaceTranslator } from "@t3tools/shared/interfaceLanguage";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

// A colon before a digit is a port (`example.com:8443`), not a scheme.
const URL_SCHEME = /^[a-z][a-z\d+.-]*:(?!\d)/iu;

function parseWebAddress(raw: string): URL | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > 4096) return null;
  let url: URL;
  try {
    // 1Password keeps addresses as typed, often without a scheme.
    url = new URL(URL_SCHEME.test(trimmed) ? trimmed : `https://${trimmed}`);
  } catch {
    return null;
  }
  return url.protocol === "http:" || url.protocol === "https:" ? url : null;
}

/**
 * The site's own `/favicon.ico` for an item's first public web address. Never a favicon service:
 * it would learn every site the user has a login for.
 */
export function vaultItemFaviconUrl(urls: ReadonlyArray<string>): string | null {
  for (const raw of urls) {
    const url = parseWebAddress(raw);
    if (url === null || !isPublicFaviconHost(url.hostname)) continue;
    return `${url.origin}/favicon.ico`;
  }
  return null;
}

/** An item's address as a link a browser can open, or null when it is not a web address. */
export function vaultItemWebsiteUrl(raw: string): string | null {
  return parseWebAddress(raw)?.href ?? null;
}

const INITIAL_CHARACTER = /[\p{L}\p{N}]/u;

/** The two characters 1Password draws on an item without a site icon. */
export function onePasswordItemInitials(title: string): string {
  return Array.from(title)
    .filter((character) => INITIAL_CHARACTER.test(character))
    .slice(0, 2)
    .join("")
    .toUpperCase();
}

const decodeAccount = Schema.decodeUnknownOption(OnePasswordVaultAccountSetting);

/** What a draft saves as, or null when `op --account` would reject it. Empty means the CLI default. */
export function parseOnePasswordAccountDraft(draft: string): OnePasswordVaultAccountSetting | null {
  return Option.getOrNull(decodeAccount(draft.trim()));
}

/** The item with its fields when the server has read it already; the item list names no fields. */
export function onePasswordReadItem(item: OnePasswordItemSummary): OnePasswordItem | null {
  const { fields, hasPassword, hasOtp } = item;
  return fields === undefined || hasPassword === undefined || hasOtp === undefined
    ? null
    : { ...item, fields, hasPassword, hasOtp };
}

/** The field `op` marks as the password, else the first concealed one. */
export function onePasswordPasswordField(item: OnePasswordItem): OnePasswordItemField | null {
  if (!item.hasPassword) return null;
  return (
    item.fields.find((field) => field.purpose === "PASSWORD") ??
    item.fields.find((field) => field.type === "CONCEALED") ??
    null
  );
}

export function onePasswordOtpField(item: OnePasswordItem): OnePasswordItemField | null {
  if (!item.hasOtp) return null;
  return item.fields.find((field) => field.type === "OTP") ?? null;
}

const PLAIN_FIELD_TYPES: ReadonlySet<string> = new Set([
  "STRING",
  "EMAIL",
  "URL",
  "PHONE",
  "DATE",
  "MONTH_YEAR",
  "MENU",
]);

/** Whether a field's value may show without a click. Notes and every type not listed stay hidden. */
export function onePasswordFieldShowsValue(field: OnePasswordItemField): boolean {
  const purpose = field.purpose?.toUpperCase();
  return (
    PLAIN_FIELD_TYPES.has(field.type.toUpperCase()) && purpose !== "NOTES" && purpose !== "PASSWORD"
  );
}

/**
 * A plain field's value as 1Password shows it. `op` reports a date as epoch seconds and a
 * month as `YYYYMM`; anything else, and anything not in that shape, shows as it is.
 */
export function onePasswordFieldDisplayValue(
  field: Pick<OnePasswordItemField, "type">,
  value: string,
  translator: InterfaceTranslator,
): string {
  const type = field.type.toUpperCase();
  if (type === "DATE" && /^\d{1,11}$/u.test(value)) {
    // A date has no time zone, so it reads the same wherever it is opened.
    return translator.date(Number(value) * 1000, { timeZone: "UTC" });
  }
  if (type === "MONTH_YEAR" && /^\d{6}$/u.test(value)) {
    return `${value.slice(4)}/${value.slice(0, 4)}`;
  }
  return value;
}

export interface OnePasswordItemDetailFields {
  readonly password: OnePasswordItemField | null;
  readonly otp: OnePasswordItemField | null;
  /** The remaining fields by section in item order, the unnamed section first. */
  readonly sections: ReadonlyArray<{
    readonly title: string | null;
    readonly fields: ReadonlyArray<OnePasswordItemField>;
  }>;
}

export function onePasswordItemDetailFields(item: OnePasswordItem): OnePasswordItemDetailFields {
  const password = onePasswordPasswordField(item);
  const otp = onePasswordOtpField(item);
  // The server reads `username` from this field and keeps no revealable value for it.
  const usernameFieldId =
    item.username === undefined
      ? undefined
      : (item.fields.find((field) => field.purpose?.toUpperCase() === "USERNAME")?.id ??
        "username");
  const unnamed: Array<OnePasswordItemField> = [];
  const named = new Map<string, Array<OnePasswordItemField>>();
  for (const field of item.fields) {
    if (field.id === usernameFieldId || field.id === password?.id || field.id === otp?.id) continue;
    if (field.section === undefined) {
      unnamed.push(field);
      continue;
    }
    const fields = named.get(field.section);
    if (fields === undefined) named.set(field.section, [field]);
    else fields.push(field);
  }
  return {
    password,
    otp,
    sections: [
      ...(unnamed.length > 0 ? [{ title: null, fields: unnamed }] : []),
      ...Array.from(named, ([title, fields]) => ({ title, fields })),
    ],
  };
}

const KNOWN_CATEGORIES = [
  "LOGIN",
  "PASSWORD",
  "API_CREDENTIAL",
  "SECURE_NOTE",
  "SSH_KEY",
  "SERVER",
  "DOCUMENT",
  "DATABASE",
  "CREDIT_CARD",
  "IDENTITY",
  "SOFTWARE_LICENSE",
  "WIRELESS_ROUTER",
  "BANK_ACCOUNT",
  "EMAIL_ACCOUNT",
  "MEMBERSHIP",
  "PASSPORT",
  "DRIVER_LICENSE",
  "REWARD_PROGRAM",
  "SOCIAL_SECURITY_NUMBER",
  "OUTDOOR_LICENSE",
  "MEDICAL_RECORD",
  "CRYPTO_WALLET",
] as const;

/** A category `op` reports, in the interface language. One this list predates reads as its id in words. */
export function onePasswordCategoryLabel(
  category: string,
  translator: InterfaceTranslator,
): string {
  const id = category.trim().toUpperCase();
  const known = KNOWN_CATEGORIES.find((candidate) => candidate === id);
  if (known !== undefined) return translator.message(`onePasswordVault.category.${known}`);
  const words = id.replaceAll("_", " ").trim().toLowerCase();
  return words.length === 0
    ? translator.message("onePasswordVault.category.other")
    : `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
}

export type OnePasswordItemListRow =
  | {
      readonly kind: "month";
      readonly key: string;
      /** Null for items without a change date. */
      readonly label: string | null;
    }
  | { readonly kind: "item"; readonly key: string; readonly item: OnePasswordItemSummary };

/** Items in the order given, with a header before each run that changed in the same month. */
export function onePasswordItemRowsByMonth(
  items: ReadonlyArray<OnePasswordItemSummary>,
  locale: string,
): ReadonlyArray<OnePasswordItemListRow> {
  // Formats in the viewer's time zone, as 1Password does, so the label is also the month's identity.
  const monthFormat = new Intl.DateTimeFormat(locale, { month: "long", year: "numeric" });
  const rows: Array<OnePasswordItemListRow> = [];
  let currentMonth: string | null | undefined;
  for (const item of items) {
    const time = item.updatedAt === undefined ? Number.NaN : Date.parse(item.updatedAt);
    const month = Number.isNaN(time) ? null : monthFormat.format(time);
    if (month !== currentMonth) {
      currentMonth = month;
      rows.push({
        kind: "month",
        // A month can start twice when pages arrive out of order, so the first item makes it unique.
        key: `month:${item.id}`,
        label: month,
      });
    }
    rows.push({ kind: "item", key: item.id, item });
  }
  return rows;
}

/** Pages loaded so far, in order; a reload between pages can shift an item onto the next one. */
export function mergeOnePasswordSearchPages(pages: ReadonlyArray<OnePasswordVaultSearchResult>): {
  readonly items: ReadonlyArray<OnePasswordItemSummary>;
  readonly total: number;
} {
  const items = new Map<string, OnePasswordItemSummary>();
  for (const page of pages) {
    for (const item of page.items) {
      if (!items.has(item.id)) items.set(item.id, item);
    }
  }
  return { items: [...items.values()], total: pages.at(-1)?.total ?? 0 };
}

export interface OnePasswordVaultStatusView {
  readonly title: string;
  readonly detail: string | null;
  readonly action: "load" | "reload" | null;
  /** `op` is running, so starting another load does nothing. */
  readonly busy: boolean;
}

export function onePasswordVaultStatusView(
  status: OnePasswordVaultStatus,
  translator: InterfaceTranslator,
): OnePasswordVaultStatusView {
  const translate = translator.message;
  switch (status.state) {
    case "disabled":
      return {
        title: translate("onePasswordVault.status.disabled"),
        detail: null,
        action: null,
        busy: false,
      };
    case "idle":
      return {
        title: translate("onePasswordVault.status.idle"),
        detail: null,
        action: "load",
        busy: false,
      };
    case "loading":
      return {
        title: translate("onePasswordVault.status.loading"),
        detail: null,
        action: "load",
        busy: true,
      };
    case "error":
      return {
        title: translate(`onePasswordVault.error.${status.reason}`),
        detail: null,
        action: "load",
        busy: false,
      };
    case "ready": {
      const time = translator.date(status.loadedAt, { timeStyle: "short" });
      return {
        title: translate("onePasswordVault.status.ready", {
          items: translator.number(status.itemCount),
          vaults: translator.number(status.vaults.length),
          time,
        }),
        detail: status.reloading
          ? translate("onePasswordVault.status.reloading")
          : status.reloadError === undefined
            ? null
            : `${translate("onePasswordVault.status.reloadFailed", { time })} ${translate(`onePasswordVault.error.${status.reloadError}`)}`,
        action: "reload",
        busy: status.reloading === true,
      };
    }
  }
}
