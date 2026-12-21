// Agent-facing 1Password tools. No field here may carry a secret value: tool arguments and
// results are persisted in thread history, provider logs and traces, and sent to the model.
import * as Schema from "effect/Schema";

import { NonNegativeInt, PositiveInt, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { PreviewTabId } from "./preview.ts";
import {
  OnePasswordItemField,
  OnePasswordItemSummary,
  OnePasswordVaultFailureReason,
} from "./vault.ts";

export const VaultMcpSearchInput = Schema.Struct({
  query: Schema.optional(
    Schema.String.check(Schema.isMaxLength(200)).annotate({
      description:
        "Words to match in title, username, website, tags and vault. Omit to list items.",
    }),
  ),
  vault: Schema.optional(
    Schema.String.check(Schema.isMaxLength(128)).annotate({
      description: "Only this vault, by name or id.",
    }),
  ),
  limit: Schema.optional(
    PositiveInt.check(Schema.isLessThanOrEqualTo(50)).annotate({
      description: "Maximum items. Default 20.",
    }),
  ),
});
export type VaultMcpSearchInput = typeof VaultMcpSearchInput.Type;

export const VaultMcpSearchResult = Schema.Struct({
  items: Schema.Array(OnePasswordItemSummary),
  total: NonNegativeInt,
});
export type VaultMcpSearchResult = typeof VaultMcpSearchResult.Type;

export const VaultMcpUseItem = Schema.Struct({
  itemId: TrimmedNonEmptyString.annotate({ description: "Item id from t3_vault_search." }),
  fieldId: Schema.optional(
    TrimmedNonEmptyString.annotate({
      description:
        "Field id from prepare. For a Secure Note, file defaults to the note text (notesPlain). Otherwise file and fill use the password, otp uses the one-time password. prepare ignores this.",
    }),
  ),
});
export type VaultMcpUseItem = typeof VaultMcpUseItem.Type;

export const VaultMcpUseInput = Schema.Struct({
  action: Schema.Literals(["prepare", "file", "fill", "otp"]).annotate({
    description:
      "prepare: read the items from 1Password now, before the work starts, and return their field ids, no values. file: write each value to a private file and return its path for your shell commands. fill: type it into a password field in the preview browser. otp: return the current one-time code.",
  }),
  items: Schema.Array(VaultMcpUseItem)
    .check(Schema.isMinLength(1), Schema.isMaxLength(10))
    .annotate({
      description:
        "The values to use, one per entry, and only those the task needs. fill takes one.",
    }),
  locator: Schema.optional(
    TrimmedNonEmptyString.annotate({
      description: "fill only: the password field's locator from preview_snapshot.",
    }),
  ),
  tabId: Schema.optional(
    PreviewTabId.annotate({ description: "fill only: the preview tab. Default: the current tab." }),
  ),
});
export type VaultMcpUseInput = typeof VaultMcpUseInput.Type;

export const EMPTY_SECURE_NOTE_WARNING =
  "1Password returned no note text. Check the note in 1Password. Retry only after it changes.";

export const VaultMcpUseValue = Schema.Union([
  Schema.Struct({
    action: Schema.Literal("prepare"),
    itemId: Schema.String,
    itemTitle: Schema.String,
    fields: Schema.Array(OnePasswordItemField),
    warning: Schema.optionalKey(Schema.Literal(EMPTY_SECURE_NOTE_WARNING)),
  }),
  Schema.Struct({
    action: Schema.Literal("file"),
    itemId: Schema.String,
    file: Schema.String.annotate({
      description: 'Holds the value. Read it inside your command, e.g. PASS="$(cat <file>)".',
    }),
    itemTitle: Schema.String,
    fieldLabel: Schema.String,
    expiresInSeconds: NonNegativeInt,
  }),
  Schema.Struct({
    action: Schema.Literal("fill"),
    itemId: Schema.String,
    itemTitle: Schema.String,
    fieldLabel: Schema.String,
  }),
  Schema.Struct({
    action: Schema.Literal("otp"),
    itemId: Schema.String,
    code: Schema.String,
    expiresInSeconds: NonNegativeInt,
    itemTitle: Schema.String,
  }),
]);
export type VaultMcpUseValue = typeof VaultMcpUseValue.Type;

export const VaultMcpUseResult = Schema.Struct({
  results: Schema.Array(VaultMcpUseValue).annotate({ description: "One per item, in order." }),
});
export type VaultMcpUseResult = typeof VaultMcpUseResult.Type;

export const VaultMcpPasswordRecipe = Schema.Struct({
  length: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 64 }))),
  letters: Schema.optional(Schema.Boolean),
  digits: Schema.optional(Schema.Boolean),
  symbols: Schema.optional(Schema.Boolean),
});
export type VaultMcpPasswordRecipe = typeof VaultMcpPasswordRecipe.Type;

export const VaultMcpChangeInput = Schema.Struct({
  action: Schema.Literals(["create", "update", "refresh"]).annotate({
    description:
      "create or update an item, or refresh: reload every item from 1Password. Each waits for the user to approve a card.",
  }),
  reason: TrimmedNonEmptyString.check(Schema.isMaxLength(500)).annotate({
    description: "Why, shown to the user on the approval card.",
  }),
  itemId: Schema.optional(TrimmedNonEmptyString.annotate({ description: "update only." })),
  vault: Schema.optional(
    TrimmedNonEmptyString.check(Schema.isMaxLength(128)).annotate({
      description: "create only: vault name or id. Default: the account's Private vault.",
    }),
  ),
  category: Schema.optional(
    Schema.Literals(["login", "password"]).annotate({ description: "create only. Default login." }),
  ),
  title: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(200))),
  username: Schema.optional(Schema.String.check(Schema.isMaxLength(200))),
  url: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(2048))),
  tags: Schema.optional(
    Schema.Array(TrimmedNonEmptyString.check(Schema.isMaxLength(64))).check(Schema.isMaxLength(20)),
  ),
  generatePassword: Schema.optional(
    VaultMcpPasswordRecipe.annotate({
      description: "1Password generates the password. {} uses 32 letters, digits and symbols.",
    }),
  ),
  secretFile: Schema.optional(
    TrimmedNonEmptyString.check(Schema.isMaxLength(4096)).annotate({
      description:
        "create only, instead of generatePassword: absolute path of a file outside your working directory that holds the password. Delete it yourself afterwards.",
    }),
  ),
  timeoutMs: Schema.optional(
    Schema.Int.check(Schema.isBetween({ minimum: 1_000, maximum: 60 * 60 * 1_000 })),
  ).annotate({ description: "How long to wait for approval. Default 10 min." }),
  clientRequestId: Schema.optional(
    TrimmedNonEmptyString.check(Schema.isMaxLength(128)).annotate({
      description: "Retry key for this change. New key after a timeout or cancel.",
    }),
  ),
});
export type VaultMcpChangeInput = typeof VaultMcpChangeInput.Type;

export const VaultMcpChangeResult = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("done"),
    item: Schema.optional(OnePasswordItemSummary),
    itemCount: Schema.optional(NonNegativeInt),
  }),
  Schema.Struct({ status: Schema.Literals(["declined", "cancelled", "timed_out"]) }),
]);
export type VaultMcpChangeResult = typeof VaultMcpChangeResult.Type;

export class VaultMcpFailure extends Schema.TaggedError<VaultMcpFailure>()("VaultMcpFailure", {
  code: OnePasswordVaultFailureReason,
  message: Schema.String,
}) {}
