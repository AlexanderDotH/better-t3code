import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { NonNegativeInt, PositiveInt, TrimmedNonEmptyString } from "./baseSchemas.ts";

const ACCOUNT_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/**
 * Any value `op --account` accepts: shorthand, sign-in address, account ID, or user ID.
 * It reaches the CLI as an argument and inside a shell line, so it never starts with `-`
 * and holds no spaces, quotes or shell metacharacters.
 */
export const OnePasswordAccount = Schema.String.check(
  Schema.isMaxLength(253),
  Schema.makeFilter((value: string) =>
    ACCOUNT_PATTERN.test(value)
      ? true
      : "1Password account must be a shorthand, sign-in address, or ID with no spaces.",
  ),
).pipe(Schema.brand("OnePasswordAccount"));
export type OnePasswordAccount = typeof OnePasswordAccount.Type;

/** Empty uses the CLI's default account. */
export const OnePasswordVaultAccountSetting = Schema.Union([
  Schema.Literal(""),
  OnePasswordAccount,
]);
export type OnePasswordVaultAccountSetting = typeof OnePasswordVaultAccountSetting.Type;

export const OnePasswordVaultSettings = Schema.Struct({
  /** Off, the server never runs `op` for the vault and holds no items. */
  enabled: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  account: OnePasswordVaultAccountSetting.pipe(
    Schema.withDecodingDefault(Effect.succeed("" as const)),
  ),
  /** Grants agent threads the `vault` MCP capability while `enabled` is on. */
  agentAccess: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
});
export type OnePasswordVaultSettings = typeof OnePasswordVaultSettings.Type;

export const OnePasswordVaultSettingsPatch = Schema.Struct({
  enabled: Schema.optionalKey(Schema.Boolean),
  account: Schema.optionalKey(OnePasswordVaultAccountSetting),
  agentAccess: Schema.optionalKey(Schema.Boolean),
});
export type OnePasswordVaultSettingsPatch = typeof OnePasswordVaultSettingsPatch.Type;

export const OnePasswordItemField = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  /** As `op` reports it: STRING, CONCEALED, OTP, EMAIL, URL, PHONE, DATE, MENU, ... */
  type: Schema.String,
  /** USERNAME, PASSWORD or NOTES when `op` marks the field's purpose. */
  purpose: Schema.optionalKey(Schema.String),
  section: Schema.optionalKey(Schema.String),
});
export type OnePasswordItemField = typeof OnePasswordItemField.Type;

/** Everything here is plaintext metadata. Field values other than `username` stay sealed on the server. */
export const OnePasswordItemSummary = Schema.Struct({
  id: TrimmedNonEmptyString,
  title: Schema.String,
  vaultId: Schema.String,
  vaultName: Schema.String,
  /** As `op` reports it: LOGIN, PASSWORD, API_CREDENTIAL, SECURE_NOTE, ... */
  category: Schema.String,
  username: Schema.optionalKey(Schema.String),
  /** Website addresses, primary first. */
  urls: Schema.Array(Schema.String),
  tags: Schema.Array(Schema.String),
  /**
   * Fields that hold a value. These three are absent until the server read the item with its
   * values: the item list names no fields.
   */
  fields: Schema.optionalKey(Schema.Array(OnePasswordItemField)),
  hasPassword: Schema.optionalKey(Schema.Boolean),
  hasOtp: Schema.optionalKey(Schema.Boolean),
  updatedAt: Schema.optionalKey(Schema.String),
});
export type OnePasswordItemSummary = typeof OnePasswordItemSummary.Type;

/** An item the server read with its values, which stay sealed there. */
export const OnePasswordItem = Schema.Struct({
  ...OnePasswordItemSummary.fields,
  fields: Schema.Array(OnePasswordItemField),
  hasPassword: Schema.Boolean,
  hasOtp: Schema.Boolean,
});
export type OnePasswordItem = typeof OnePasswordItem.Type;

export const OnePasswordVaultSummary = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  itemCount: NonNegativeInt,
});
export type OnePasswordVaultSummary = typeof OnePasswordVaultSummary.Type;

export const OnePasswordCategorySummary = Schema.Struct({
  /** As `op` reports it: LOGIN, PASSWORD, API_CREDENTIAL, SECURE_NOTE, ... */
  id: Schema.String,
  itemCount: NonNegativeInt,
});
export type OnePasswordCategorySummary = typeof OnePasswordCategorySummary.Type;

/** Why a run of the 1Password CLI failed. Never carries CLI output. */
export const OnePasswordCliFailureReason = Schema.Literals([
  "cli_missing",
  "not_authorized",
  "timed_out",
  "parse_failed",
  "failed",
]);
export type OnePasswordCliFailureReason = typeof OnePasswordCliFailureReason.Type;

/** Times are epoch milliseconds. */
export const OnePasswordVaultStatus = Schema.Union([
  Schema.Struct({ state: Schema.Literal("disabled") }),
  /** Enabled, nothing loaded yet: enabling at runtime never runs `op` by itself. */
  Schema.Struct({ state: Schema.Literal("idle") }),
  Schema.Struct({ state: Schema.Literal("loading"), startedAt: NonNegativeInt }),
  Schema.Struct({
    state: Schema.Literal("ready"),
    loadedAt: NonNegativeInt,
    itemCount: NonNegativeInt,
    vaults: Schema.Array(OnePasswordVaultSummary),
    /** Categories that hold at least one item. Absent on servers that predate the filter. */
    categories: Schema.optionalKey(Schema.Array(OnePasswordCategorySummary)),
    /** A reload is running; the items from `loadedAt` stay usable meanwhile. */
    reloading: Schema.optionalKey(Schema.Boolean),
    /** The last reload failed; these are still the items from `loadedAt`. */
    reloadError: Schema.optionalKey(OnePasswordCliFailureReason),
  }),
  Schema.Struct({
    state: Schema.Literal("error"),
    reason: OnePasswordCliFailureReason,
    at: NonNegativeInt,
  }),
]);
export type OnePasswordVaultStatus = typeof OnePasswordVaultStatus.Type;

export const ONE_PASSWORD_VAULT_SEARCH_DEFAULT_LIMIT = 50;

export const OnePasswordVaultSearchInput = Schema.Struct({
  query: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(200))),
  vaultId: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(128))),
  /** Only this category, as `op` reports it. */
  category: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(64))),
  /** Default `title`. `updated` lists the most recently changed items first. */
  sort: Schema.optionalKey(Schema.Literals(["title", "updated"])),
  offset: Schema.optionalKey(NonNegativeInt),
  limit: Schema.optionalKey(PositiveInt.check(Schema.isLessThanOrEqualTo(100))),
});
export type OnePasswordVaultSearchInput = typeof OnePasswordVaultSearchInput.Type;

export const OnePasswordVaultSearchResult = Schema.Struct({
  items: Schema.Array(OnePasswordItemSummary),
  total: NonNegativeInt,
  offset: NonNegativeInt,
});
export type OnePasswordVaultSearchResult = typeof OnePasswordVaultSearchResult.Type;

export const OnePasswordVaultReadItemInput = Schema.Struct({ itemId: TrimmedNonEmptyString });
export type OnePasswordVaultReadItemInput = typeof OnePasswordVaultReadItemInput.Type;

export const OnePasswordVaultRevealInput = Schema.Struct({
  itemId: TrimmedNonEmptyString,
  fieldId: TrimmedNonEmptyString,
});
export type OnePasswordVaultRevealInput = typeof OnePasswordVaultRevealInput.Type;

/** An OTP field reveals its current code, never its seed. */
export const OnePasswordVaultRevealResult = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("value"), value: Schema.String }),
  Schema.Struct({
    kind: Schema.Literal("otp"),
    code: Schema.String,
    periodSeconds: PositiveInt,
    expiresInSeconds: NonNegativeInt,
  }),
]);
export type OnePasswordVaultRevealResult = typeof OnePasswordVaultRevealResult.Type;

/** `op://vault/item[/section]/field` references, optionally with `?ssh-format=openssh`. */
export const VaultScriptReadInput = Schema.Struct({
  refs: Schema.Array(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(512))).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(50),
  ),
});
export type VaultScriptReadInput = typeof VaultScriptReadInput.Type;

/**
 * Plaintext values by reference, for loopback callers only. Holds only references whose item T3
 * already read; any other reference is absent.
 */
export const VaultScriptReadResult = Schema.Struct({
  values: Schema.Record(Schema.String, Schema.String),
});
export type VaultScriptReadResult = typeof VaultScriptReadResult.Type;

const ONE_PASSWORD_VAULT_FAILURE_MESSAGES = {
  disabled: "The 1Password integration is off on this environment.",
  agent_access_disabled:
    "Agent access to 1Password is off. The user can turn it on in Settings > Better T3 > Integrations.",
  not_loaded:
    "1Password items are not loaded. The user can load them in Settings > Better T3 > Integrations.",
  loading: "1Password items are still loading. Try again shortly.",
  item_not_found: "That item is not in the loaded 1Password items. Search again.",
  field_not_found: "That item has no such field.",
  otp_unavailable: "That item has no usable one-time password.",
  no_website: "That item has no website, so it cannot be filled.",
  fill_rejected:
    "The target is not a password field on a site this item belongs to, so nothing was typed.",
  secret_file_rejected:
    "secretFile must be an absolute path to a small regular file outside the thread's working directory.",
  invalid_request: "The request is not valid.",
  no_active_run: "Asking the user to approve requires an active run owned by this agent session.",
  request_failed: "Could not show the approval card. Try again.",
  load_failed: "1Password could not be read.",
  write_failed: "1Password did not save the change.",
  file_failed: "Could not write the private file.",
} as const;

export const OnePasswordVaultFailureReason = Schema.Literals(
  Object.keys(ONE_PASSWORD_VAULT_FAILURE_MESSAGES) as Array<
    keyof typeof ONE_PASSWORD_VAULT_FAILURE_MESSAGES
  >,
);
export type OnePasswordVaultFailureReason = typeof OnePasswordVaultFailureReason.Type;

export class OnePasswordVaultError extends Schema.TaggedError<OnePasswordVaultError>()(
  "OnePasswordVaultError",
  {
    reason: OnePasswordVaultFailureReason,
    /** For load and write failures: why the CLI failed. */
    cliReason: Schema.optionalKey(OnePasswordCliFailureReason),
    /** Server-composed text only, never CLI output or a value. */
    detail: Schema.optionalKey(Schema.String),
    cause: Schema.optionalKey(Schema.Defect()),
  },
) {
  override get message(): string {
    const base = ONE_PASSWORD_VAULT_FAILURE_MESSAGES[this.reason];
    return this.detail === undefined ? base : `${base} ${this.detail}`;
  }
}
