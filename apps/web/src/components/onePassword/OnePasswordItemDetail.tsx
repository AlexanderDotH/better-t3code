import {
  onePasswordFieldDisplayValue,
  onePasswordFieldShowsValue,
  onePasswordItemDetailFields,
  vaultItemWebsiteUrl,
} from "@t3tools/client-runtime/one-password-vault";
import type {
  OnePasswordItem,
  OnePasswordItemField,
  OnePasswordItemSummary,
  OnePasswordVaultRevealResult,
} from "@t3tools/contracts";
import { CheckIcon, CopyIcon, ExternalLinkIcon, EyeIcon, EyeOffIcon } from "lucide-react";
import { useEffect, useEffectEvent, useState, type ReactNode } from "react";

import { namedClipboardTarget, useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { useInterfaceTranslator } from "~/hooks/useInterfaceTranslator";
import { ensureLocalApi } from "~/localApi";
import { cn } from "~/lib/utils";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { ScrollArea } from "../ui/scroll-area";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { OnePasswordItemIcon, OnePasswordVaultGlyph } from "./OnePasswordItemIcon";
import { IconSwap } from "../ui/icon-swap";

/** Reads one item's fields from the server. Null when it could not be read. */
export type OnePasswordReadItem = (itemId: string) => Promise<OnePasswordItem | null>;

/** Reads one field's value from the server. Null when it could not be read; the reason stays unsaid. */
export type OnePasswordReveal = (
  itemId: string,
  fieldId: string,
) => Promise<OnePasswordVaultRevealResult | null>;

const REVEAL_VISIBLE_MS = 30_000;
// A fixed length, so the mask says nothing about the value behind it.
const CONCEALED_MASK = "••••••••••";

/**
 * One item as 1Password lays it out. The item list names no fields, so the pane reads the item
 * first; the server asks 1Password only the first time. Every value read from the server lives in
 * this component's state, so the caller keys it by item and the values go when the selection does.
 */
export function OnePasswordItemDetail({
  item,
  readItem,
  reveal,
}: {
  readonly item: OnePasswordItemSummary;
  readonly readItem: OnePasswordReadItem;
  readonly reveal: OnePasswordReveal;
}) {
  const translate = useInterfaceTranslator().message;
  // Absent while it loads, null when the read failed.
  const [read, setRead] = useState<OnePasswordItem | null | undefined>(undefined);
  const readFields = useEffectEvent((isCurrent: () => boolean) => {
    void readItem(item.id).then((result) => {
      if (isCurrent()) setRead(result);
    });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the item's fields from the server once; this pane is keyed by item, so they are dropped with it
  useEffect(() => {
    let current = true;
    readFields(() => current);
    return () => {
      current = false;
    };
  }, []);

  return (
    <ScrollArea scrollFade>
      <div className="mx-auto flex w-full max-w-2xl flex-col gap-4 px-4 py-5 @2xl/vault:px-6">
        <header className="flex min-w-0 items-center gap-3.5">
          <OnePasswordItemIcon item={item} size="detail" />
          <div className="min-w-0 flex-1">
            <h3 className="line-clamp-2 wrap-anywhere text-xl leading-7 font-semibold text-foreground">
              {item.title}
            </h3>
            <p className="mt-1 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
              <OnePasswordVaultGlyph />
              <span className="truncate">{item.vaultName}</span>
            </p>
          </div>
        </header>

        {read === undefined ? (
          <FieldCard>
            <p className="px-3.5 py-3 text-sm text-muted-foreground">
              {translate("onePasswordVault.status.loading")}
            </p>
          </FieldCard>
        ) : read === null ? (
          <FieldCard>
            <p className="px-3.5 py-3 text-sm text-destructive-foreground">
              {translate("onePasswordVault.item.readFailed")}
            </p>
          </FieldCard>
        ) : (
          <OnePasswordItemFields item={read} reveal={reveal} />
        )}
      </div>
    </ScrollArea>
  );
}

function OnePasswordItemFields({
  item,
  reveal,
}: {
  readonly item: OnePasswordItem;
  readonly reveal: OnePasswordReveal;
}) {
  const translator = useInterfaceTranslator();
  const translate = translator.message;
  const layout = onePasswordItemDetailFields(item);
  // Absent while loading, null when the read failed.
  const [plainValues, setPlainValues] = useState<Readonly<Record<string, string | null>>>({});
  const readPlainValues = useEffectEvent((isCurrent: () => boolean) => {
    for (const section of layout.sections) {
      for (const field of section.fields) {
        if (!onePasswordFieldShowsValue(field)) continue;
        void reveal(item.id, field.id).then((result) => {
          if (!isCurrent()) return;
          const value =
            result?.kind === "value"
              ? onePasswordFieldDisplayValue(field, result.value, translator)
              : null;
          setPlainValues((current) => ({ ...current, [field.id]: value }));
        });
      }
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the item's plain field values from the server once, in parallel; this pane is keyed by item, so they are dropped with it
  useEffect(() => {
    let current = true;
    readPlainValues(() => current);
    return () => {
      current = false;
    };
  }, []);

  const updatedAt = item.updatedAt === undefined ? Number.NaN : Date.parse(item.updatedAt);
  const fieldRow = (field: OnePasswordItemField, label: string) =>
    onePasswordFieldShowsValue(field) ? (
      <PlainValueRow key={field.id} label={label} value={plainValues[field.id]} />
    ) : (
      <ConcealedValueRow
        key={field.id}
        label={label}
        itemId={item.id}
        fieldId={field.id}
        reveal={reveal}
      />
    );

  return (
    <>
      {item.username !== undefined || layout.password !== null || layout.otp !== null ? (
        <FieldCard>
          {item.username === undefined ? null : (
            <PlainValueRow
              label={translate("onePasswordVault.field.username")}
              value={item.username}
            />
          )}
          {layout.password === null
            ? null
            : fieldRow(layout.password, translate("onePasswordVault.field.password"))}
          {layout.otp === null
            ? null
            : fieldRow(layout.otp, translate("onePasswordVault.field.otp"))}
        </FieldCard>
      ) : null}

      {item.urls.length > 0 ? (
        <FieldCard>
          {[...new Set(item.urls)].map((address) => (
            <WebsiteRow key={address} address={address} />
          ))}
        </FieldCard>
      ) : null}

      {layout.sections.map((section) => (
        <FieldCard key={section.title ?? ""} title={section.title}>
          {section.fields.map((field) =>
            fieldRow(
              field,
              field.purpose?.toUpperCase() === "NOTES"
                ? translate("onePasswordVault.field.notes")
                : field.label,
            ),
          )}
        </FieldCard>
      ))}

      {item.tags.length > 0 ? (
        <FieldCard>
          <div className="flex flex-col gap-1.5 px-3.5 py-2.5">
            <span className="text-xs text-muted-foreground">
              {translate("onePasswordVault.field.tags")}
            </span>
            <div className="flex flex-wrap gap-1.5">
              {[...new Set(item.tags)].map((tag) => (
                <Badge key={tag} variant="secondary">
                  {tag}
                </Badge>
              ))}
            </div>
          </div>
        </FieldCard>
      ) : null}

      {Number.isNaN(updatedAt) ? null : (
        <p className="px-1 text-center text-xs text-muted-foreground">
          {translate("onePasswordVault.field.updated", {
            time: translator.date(updatedAt, { timeStyle: "short" }),
          })}
        </p>
      )}
    </>
  );
}

function FieldCard(props: { readonly title?: string | null; readonly children: ReactNode }) {
  return (
    <section className="flex flex-col gap-1.5">
      {props.title ? (
        <h4 className="px-1 text-2xs font-semibold tracking-wide text-muted-foreground uppercase">
          {props.title}
        </h4>
      ) : null}
      <div className="divide-y divide-border/60 overflow-hidden rounded-xl border border-border/70 bg-card/60">
        {props.children}
      </div>
    </section>
  );
}

function FieldRow(props: {
  readonly label: string;
  readonly actions?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <div className="flex min-h-13 items-center gap-2 py-2 ps-3.5 pe-2">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-xs text-muted-foreground">{props.label}</span>
        {props.children}
      </div>
      {props.actions ? (
        <div className="flex shrink-0 items-center gap-0.5 self-start pt-1.5">{props.actions}</div>
      ) : null}
    </div>
  );
}

function PlainValueRow(props: {
  readonly label: string;
  /** Undefined while it loads, null when it could not be read. */
  readonly value: string | null | undefined;
}) {
  const translate = useInterfaceTranslator().message;
  const { value } = props;
  return (
    <FieldRow
      label={props.label}
      actions={
        typeof value === "string" ? <CopyAction label={props.label} read={() => value} /> : null
      }
    >
      {value === undefined ? (
        <span aria-hidden className="my-1 h-3 w-28 max-w-full rounded-sm bg-muted" />
      ) : value === null ? (
        <span className="text-sm text-destructive-foreground">
          {translate("onePasswordVault.revealFailed")}
        </span>
      ) : (
        <span className="wrap-anywhere whitespace-pre-wrap text-sm text-foreground">{value}</span>
      )}
    </FieldRow>
  );
}

interface ShownValue {
  readonly text: string;
  /** Set for a one-time code: how long it was still valid when it was read. */
  readonly expiresInSeconds: number | null;
}

function ConcealedValueRow(props: {
  readonly label: string;
  readonly itemId: string;
  readonly fieldId: string;
  readonly reveal: OnePasswordReveal;
}) {
  const translate = useInterfaceTranslator().message;
  const [shown, setShown] = useState<ShownValue | null>(null);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a shown value hides itself after 30 s, or when its one-time code expires
  useEffect(() => {
    if (shown === null) return;
    const visibleMs =
      shown.expiresInSeconds === null
        ? REVEAL_VISIBLE_MS
        : Math.min(REVEAL_VISIBLE_MS, Math.max(1, shown.expiresInSeconds) * 1000);
    const timer = window.setTimeout(() => setShown(null), visibleMs);
    return () => window.clearTimeout(timer);
  }, [shown]);

  const read = async (): Promise<ShownValue | null> => {
    setPending(true);
    setFailed(false);
    const result = await props.reveal(props.itemId, props.fieldId);
    setPending(false);
    if (result === null) {
      setFailed(true);
      return null;
    }
    return result.kind === "otp"
      ? { text: result.code, expiresInSeconds: result.expiresInSeconds }
      : { text: result.value, expiresInSeconds: null };
  };
  const toggle = async () => {
    if (shown !== null) {
      setShown(null);
      return;
    }
    const next = await read();
    if (next !== null) setShown(next);
  };

  return (
    <FieldRow
      label={props.label}
      actions={
        <>
          <RowAction
            action={translate(
              shown === null ? "onePasswordVault.action.show" : "onePasswordVault.action.hide",
            )}
            field={props.label}
            disabled={pending}
            onClick={() => void toggle()}
          >
            {shown === null ? <EyeIcon /> : <EyeOffIcon />}
          </RowAction>
          <CopyAction
            label={props.label}
            disabled={pending}
            read={async () => (shown ?? (await read()))?.text ?? null}
          />
        </>
      }
    >
      {failed ? (
        <span className="text-sm text-destructive-foreground">
          {translate("onePasswordVault.revealFailed")}
        </span>
      ) : shown === null ? (
        <span aria-hidden className="text-base/5 tracking-widest text-muted-foreground select-none">
          {CONCEALED_MASK}
        </span>
      ) : (
        <span className="flex min-w-0 flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
          <span
            className={cn(
              "wrap-anywhere whitespace-pre-wrap font-mono text-sm text-foreground",
              shown.expiresInSeconds !== null && "tracking-wider tabular-nums",
            )}
          >
            {shown.expiresInSeconds === null ? shown.text : groupOneTimeCode(shown.text)}
          </span>
          {shown.expiresInSeconds === null ? null : (
            <span className="text-xs text-muted-foreground">
              {translate("onePasswordVault.otp.expires", { seconds: shown.expiresInSeconds })}
            </span>
          )}
        </span>
      )}
    </FieldRow>
  );
}

/** `123456` reads as `123 456`. The copy stays unspaced. */
function groupOneTimeCode(code: string): string {
  return /^\d{6,8}$/.test(code)
    ? `${code.slice(0, Math.ceil(code.length / 2))} ${code.slice(Math.ceil(code.length / 2))}`
    : code;
}

function WebsiteRow(props: { readonly address: string }) {
  const translate = useInterfaceTranslator().message;
  const url = vaultItemWebsiteUrl(props.address);
  const label = translate("onePasswordVault.field.website");
  return (
    <FieldRow
      label={label}
      actions={
        <>
          {url === null ? null : (
            <RowAction
              action={translate("onePasswordVault.action.openWebsite")}
              field={props.address}
              onClick={() => {
                void ensureLocalApi()
                  .shell.openExternal(url)
                  .catch(() => undefined);
              }}
            >
              <ExternalLinkIcon />
            </RowAction>
          )}
          <CopyAction label={label} read={() => props.address} />
        </>
      }
    >
      <span className="wrap-anywhere text-sm text-foreground">{props.address}</span>
    </FieldRow>
  );
}

function CopyAction(props: {
  readonly label: string;
  readonly disabled?: boolean;
  readonly read: () => string | null | Promise<string | null>;
}) {
  const translate = useInterfaceTranslator().message;
  const { copyToClipboard, isCopied } = useCopyToClipboard({
    target: namedClipboardTarget("1Password value"),
  });
  const copy = async () => {
    const value = await props.read();
    if (value !== null) copyToClipboard(value);
  };
  return (
    <RowAction
      action={translate(
        isCopied ? "onePasswordVault.action.copied" : "onePasswordVault.action.copy",
      )}
      field={props.label}
      disabled={props.disabled ?? false}
      onClick={() => void copy()}
    >
      <IconSwap swapKey={isCopied ? "check" : "copy"}>
        {isCopied ? <CheckIcon /> : <CopyIcon />}
      </IconSwap>
    </RowAction>
  );
}

function RowAction(props: {
  /** What the button does, as its tooltip. */
  readonly action: string;
  /** What it acts on, so two buttons in one card read apart. */
  readonly field: string;
  readonly disabled?: boolean;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  const translate = useInterfaceTranslator().message;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label={translate("onePasswordVault.action.fieldAction", {
              action: props.action,
              label: props.field,
            })}
            disabled={props.disabled ?? false}
            onClick={props.onClick}
          >
            {props.children}
          </Button>
        }
      />
      <TooltipPopup side="top">{props.action}</TooltipPopup>
    </Tooltip>
  );
}
