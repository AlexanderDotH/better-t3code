import type { OnePasswordItemSummary } from "@t3tools/contracts";
import { createInterfaceTranslator } from "@t3tools/shared/interfaceLanguage";
import { describe, expect, it } from "vite-plus/test";

import {
  onePasswordCategoryLabel,
  onePasswordFieldDisplayValue,
  onePasswordFieldShowsValue,
  onePasswordItemDetailFields,
  onePasswordItemInitials,
  onePasswordItemRowsByMonth,
  onePasswordPasswordField,
  onePasswordVaultStatusView,
  parseOnePasswordAccountDraft,
  vaultItemFaviconUrl,
  vaultItemWebsiteUrl,
} from "./onePasswordVault.ts";

describe("vaultItemFaviconUrl", () => {
  it.each([
    {
      urls: ["https://user:pass@github.com/login?next=/"],
      expected: "https://github.com/favicon.ico",
    },
    { urls: ["github.com/login"], expected: "https://github.com/favicon.ico" },
    { urls: ["example.com:8443/app"], expected: "https://example.com:8443/favicon.ico" },
    { urls: ["http://news.example.org"], expected: "http://news.example.org/favicon.ico" },
    {
      urls: ["http://192.168.1.1", "nas.local", "localhost:3000", "https://wiki.corp.example.com"],
      expected: null,
    },
    { urls: ["ssh://github.com", "mailto:me@github.com", ""], expected: null },
    {
      urls: ["http://10.0.0.1/admin", "https://bank.example.net"],
      expected: "https://bank.example.net/favicon.ico",
    },
    { urls: [], expected: null },
  ])("uses the first public web address of $urls", ({ urls, expected }) => {
    expect(vaultItemFaviconUrl(urls)).toBe(expected);
  });
});

describe("vaultItemWebsiteUrl", () => {
  it.each([
    { address: " github.com/login ", expected: "https://github.com/login" },
    { address: "http://nas.local:5000", expected: "http://nas.local:5000/" },
    { address: "ssh://git@github.com", expected: null },
    { address: "javascript:alert(1)", expected: null },
    { address: "", expected: null },
  ])("opens $address only as a web address", ({ address, expected }) => {
    expect(vaultItemWebsiteUrl(address)).toBe(expected);
  });
});

const item = (overrides: Partial<OnePasswordItemSummary>): OnePasswordItemSummary => ({
  id: "item-1",
  title: "Example",
  vaultId: "vault-1",
  vaultName: "Private",
  category: "LOGIN",
  urls: [],
  tags: [],
  fields: [],
  hasPassword: true,
  hasOtp: false,
  ...overrides,
});

describe("1Password vault settings logic", () => {
  it("reveals the field 1Password marks as the password before any other concealed field", () => {
    const pin = { id: "pin", label: "PIN", type: "CONCEALED" };
    const password = { id: "password", label: "password", type: "CONCEALED", purpose: "PASSWORD" };
    expect(onePasswordPasswordField(item({ fields: [pin, password] }))?.id).toBe("password");
    expect(onePasswordPasswordField(item({ fields: [pin] }))?.id).toBe("pin");
    expect(onePasswordPasswordField(item({ fields: [pin], hasPassword: false }))).toBeNull();
  });

  it("saves a trimmed account, an empty one as the CLI default, and rejects what op cannot take", () => {
    expect(parseOnePasswordAccountDraft("  my.1password.com ")).toBe("my.1password.com");
    expect(parseOnePasswordAccountDraft("   ")).toBe("");
    expect(parseOnePasswordAccountDraft("my account")).toBeNull();
    expect(parseOnePasswordAccountDraft("--help")).toBeNull();
  });

  it("offers one load at a time while op runs", () => {
    const translator = createInterfaceTranslator({ language: "en", locale: "en" });
    const ready = { state: "ready", loadedAt: 0, itemCount: 2, vaults: [] } as const;
    expect(onePasswordVaultStatusView({ state: "idle" }, translator)).toMatchObject({
      action: "load",
      busy: false,
    });
    expect(
      onePasswordVaultStatusView({ state: "loading", startedAt: 0 }, translator),
    ).toMatchObject({ action: "load", busy: true });
    expect(onePasswordVaultStatusView(ready, translator)).toMatchObject({
      action: "reload",
      busy: false,
      detail: null,
    });
    expect(onePasswordVaultStatusView({ ...ready, reloading: true }, translator)).toMatchObject({
      action: "reload",
      busy: true,
    });
    expect(onePasswordVaultStatusView({ state: "disabled" }, translator).action).toBeNull();
  });
});

describe("1Password item browser logic", () => {
  it.each([
    { title: "LDS-18 Ticket Preview", expected: "LD" },
    { title: "1Password", expected: "1P" },
    { title: "  · über uns", expected: "ÜB" },
    { title: "X", expected: "X" },
    { title: "🔑 —", expected: "" },
  ])("draws $expected on the tile of $title", ({ title, expected }) => {
    expect(onePasswordItemInitials(title)).toBe(expected);
  });

  it("names categories in the interface language and reads unknown ones as words", () => {
    const german = createInterfaceTranslator({ language: "de", locale: "de-DE" });
    expect(onePasswordCategoryLabel("LOGIN", german)).toBe("Logins");
    expect(onePasswordCategoryLabel(" api_credential ", german)).toBe("API-Anmeldedaten");
    expect(onePasswordCategoryLabel("CUSTOM_ITEM_TYPE", german)).toBe("Custom item type");
    expect(onePasswordCategoryLabel("  ", german)).toBe("Sonstige");
  });

  it.each([
    { field: { type: "STRING" }, shown: true },
    { field: { type: "email" }, shown: true },
    { field: { type: "URL" }, shown: true },
    { field: { type: "MONTH_YEAR" }, shown: true },
    { field: { type: "MENU" }, shown: true },
    { field: { type: "STRING", purpose: "NOTES" }, shown: false },
    { field: { type: "STRING", purpose: "PASSWORD" }, shown: false },
    { field: { type: "CONCEALED" }, shown: false },
    { field: { type: "OTP" }, shown: false },
    { field: { type: "SSHKEY" }, shown: false },
    { field: { type: "FILE" }, shown: false },
  ])("shows $field without a click: $shown", ({ field, shown }) => {
    expect(onePasswordFieldShowsValue({ id: "field", label: "Field", ...field })).toBe(shown);
  });

  it.each([
    { type: "DATE", value: "1672444800", expected: "31.12.2022" },
    { type: "DATE", value: "2022-12-31", expected: "2022-12-31" },
    { type: "MONTH_YEAR", value: "202612", expected: "12/2026" },
    { type: "MONTH_YEAR", value: "12/2026", expected: "12/2026" },
    { type: "STRING", value: "1672444800", expected: "1672444800" },
  ])("shows the $type value $value as $expected", ({ type, value, expected }) => {
    const german = createInterfaceTranslator({ language: "de", locale: "de-DE" });
    expect(onePasswordFieldDisplayValue({ type }, value, german)).toBe(expected);
  });

  it("lays out the fields 1Password shows below the username, password and one-time code", () => {
    const layout = onePasswordItemDetailFields(
      item({
        username: "alex",
        hasOtp: true,
        fields: [
          { id: "username", label: "username", type: "STRING", purpose: "USERNAME" },
          { id: "password", label: "password", type: "CONCEALED", purpose: "PASSWORD" },
          { id: "totp", label: "one-time password", type: "OTP" },
          { id: "port", label: "port", type: "STRING", section: "Server" },
          { id: "notes", label: "notesPlain", type: "STRING", purpose: "NOTES" },
          { id: "pin", label: "PIN", type: "CONCEALED", section: "Admin" },
          { id: "host", label: "host", type: "STRING", section: "Server" },
        ],
      }),
    );
    expect(layout.password?.id).toBe("password");
    expect(layout.otp?.id).toBe("totp");
    expect(
      layout.sections.map((section) => [section.title, section.fields.map((field) => field.id)]),
    ).toEqual([
      [null, ["notes"]],
      ["Server", ["port", "host"]],
      ["Admin", ["pin"]],
    ]);
    // An API credential's plain `username` field is the summary's username too.
    const credential = onePasswordItemDetailFields(
      item({
        username: "ci-bot",
        hasPassword: false,
        fields: [
          { id: "username", label: "username", type: "STRING" },
          { id: "credential", label: "credential", type: "CONCEALED" },
        ],
      }),
    );
    expect(credential.sections).toEqual([
      {
        title: null,
        fields: [{ id: "credential", label: "credential", type: "CONCEALED" }],
      },
    ]);
  });

  it("starts a month header wherever the change month differs from the item before", () => {
    const rows = onePasswordItemRowsByMonth(
      [
        item({ id: "a", updatedAt: "2026-11-20T12:00:00Z" }),
        item({ id: "b", updatedAt: "2026-11-10T12:00:00Z" }),
        item({ id: "c", updatedAt: "2026-10-15T12:00:00Z" }),
        item({ id: "d", updatedAt: "not a date" }),
        item({ id: "e" }),
      ],
      "de-DE",
    );
    expect(rows.map((row) => (row.kind === "month" ? row.label : row.item.id))).toEqual([
      "November 2026",
      "a",
      "b",
      "Oktober 2026",
      "c",
      null,
      "d",
      "e",
    ]);
    expect(new Set(rows.map((row) => row.key)).size).toBe(rows.length);
  });
});
