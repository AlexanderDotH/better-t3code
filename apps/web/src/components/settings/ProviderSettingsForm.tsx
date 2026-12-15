import {
  deriveProviderSettingsFields as deriveSharedProviderSettingsFields,
  nextProviderConfigWithFieldValue as updateSharedProviderConfig,
  readProviderConfigNumber,
  readProviderConfigStringArray,
  type ProviderSettingsFieldModel as SharedProviderSettingsFieldModel,
  type ProviderSettingsModelOption,
  type ProviderSettingsFieldValue,
} from "@t3tools/client-runtime/providerSettingsForm";
import {
  NumberField,
  NumberFieldDecrement,
  NumberFieldGroup,
  NumberFieldIncrement,
  NumberFieldInput,
} from "../ui/number-field";
import { useState, type ReactNode } from "react";
import * as Schema from "effect/Schema";
import * as Option from "effect/Option";
import {
  acceptsSecretReference,
  isSecretReference,
  isSecretSetting,
  type EnvironmentId,
  type SecretReference,
} from "@t3tools/contracts";
import { msg, T, useGT, useMessages, type Msg } from "gt-react";
import { PlusIcon, XIcon } from "lucide-react";

import { m, type MessageResolver } from "../../i18n/messages";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { DraftInput } from "../ui/draft-input";
import { Input } from "../ui/input";
import { SecretInput } from "./SecretInput";
import { SecretSourceInput, useSecretSources } from "./SecretSourceInput";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import type { ProviderClientDefinition } from "@t3tools/provider-core/client";

export type SettingsFormDefinition = Pick<ProviderClientDefinition, "settingsSchema"> & {
  readonly driverKind?: ProviderClientDefinition["driverKind"];
};
import { SettingsRow } from "./settingsLayout";

export interface ProviderSettingsFieldModel extends SharedProviderSettingsFieldModel {
  readonly secret?: boolean | undefined;
  readonly acceptsSecretReference?: boolean | undefined;
  readonly defaultBooleanValue?: boolean | undefined;
  /** Whether the field's schema decodes a typed string; one it rejects is never stored. */
  readonly accepts?: ((value: string) => boolean) | undefined;
}

// Field text authored in contracts and the provider and source-control packages, which the server
// also imports. Keyed by that English; text not listed here shows as authored.
const PACKAGE_FIELD_TEXT: ReadonlyMap<string, string | Msg> = new Map([
  ["Binary path", msg("Binary path")],
  ["CODEX_HOME path", msg("CODEX_HOME path")],
  ["Shadow home path", msg("Shadow home path")],
  ["Launch arguments", msg("Launch arguments")],
  ["CLAUDE_CONFIG_DIR path", msg("CLAUDE_CONFIG_DIR path")],
  ["Auto-compact after", msg("Auto-compact after")],
  ["Compact idle threads", msg("Compact idle threads")],
  ["Sign-in method", msg("Sign-in method")],
  ["API key", msg("API key")],
  ["GCP project", msg("GCP project")],
  ["GCP location", msg("GCP location")],
  ["ACP source", msg("ACP source")],
  ["Registry agent ID", msg("Registry agent ID")],
  ["Executable override", msg("Executable override")],
  ["Authentication method", msg("Authentication method")],
  ["Server URL", msg("Server URL")],
  ["Server password", msg("Server password")],
  ["Access token", msg("Access token")],
  ["Atlassian account email", msg("Atlassian account email")],
  ["API token", msg("API token")],
  ["Token", msg({ context: "settings field, an access token" })`Token`],
  [
    "Path to the Codex binary used by this instance.",
    msg("Path to the Codex binary used by this instance."),
  ],
  ["Custom Codex home and config directory.", msg("Custom Codex home and config directory.")],
  [
    "Account-specific Codex home. Keeps auth.json separate while sharing state from CODEX_HOME.",
    msg(
      "Account-specific Codex home. Keeps auth.json separate while sharing state from CODEX_HOME.",
    ),
  ],
  [
    "Additional CLI arguments passed to codex app-server on session start.",
    msg("Additional CLI arguments passed to codex app-server on session start."),
  ],
  [
    "Path to the Claude binary used by this instance.",
    msg("Path to the Claude binary used by this instance."),
  ],
  [
    "Custom Claude home and config directory. Keeps .claude.json and .claude separate.",
    msg("Custom Claude home and config directory. Keeps .claude.json and .claude separate."),
  ],
  [
    "Additional CLI arguments passed on session start.",
    msg("Additional CLI arguments passed on session start."),
  ],
  [
    "Compact after 100,000 to 1,000,000 tokens. Leave empty to use Claude's default.",
    msg("Compact after 100,000 to 1,000,000 tokens. Leave empty to use Claude's default."),
  ],
  [
    "When to compact an idle thread over 200,000 tokens: after you return, just before its prompt cache expires, or never. Overrides the default in Providers > Advanced.",
    msg(
      "When to compact an idle thread over 200,000 tokens: after you return, just before its prompt cache expires, or never. Overrides the default in Providers > Advanced.",
    ),
  ],
  [
    "Google account and Gemini Enterprise use your existing plan. Gemini API key and Agent Platform charge per use to your key or Google Cloud project.",
    msg(
      "Google account and Gemini Enterprise use your existing plan. Gemini API key and Agent Platform charge per use to your key or Google Cloud project.",
    ),
  ],
  [
    "Gemini or Vertex AI express key. Stored separately on the host.",
    msg("Gemini or Vertex AI express key. Stored separately on the host."),
  ],
  [
    "Required for Gemini Enterprise. Agent Platform uses it when no API key is set.",
    msg("Required for Gemini Enterprise. Agent Platform uses it when no API key is set."),
  ],
  [
    "Region for Gemini Enterprise or Agent Platform.",
    msg("Region for Gemini Enterprise or Agent Platform."),
  ],
  [
    "Custom ACP executable. Leave empty to select automatically.",
    msg("Custom ACP executable. Leave empty to select automatically."),
  ],
  [
    "Agent identifier from the official ACP Registry, for example 'devin'.",
    msg("Agent identifier from the official ACP Registry, for example 'devin'."),
  ],
  [
    "Executable on this environment. For registry agents, this overrides the distribution executable while keeping its arguments and environment.",
    msg(
      "Executable on this environment. For registry agents, this overrides the distribution executable while keeping its arguments and environment.",
    ),
  ],
  [
    "Optional ACP authentication method ID. By default, the first agent-managed method is selected.",
    msg(
      "Optional ACP authentication method ID. By default, the first agent-managed method is selected.",
    ),
  ],
  [
    "Path to the fx binary. All fx instances on this machine share its fx login.",
    msg("Path to the fx binary. All fx instances on this machine share its fx login."),
  ],
  ["Path to the Kiro CLI binary.", msg("Path to the Kiro CLI binary.")],
  [
    "Path to the Muse Code binary on this environment. Sign in with muse login on that host.",
    msg("Path to the Muse Code binary on this environment. Sign in with muse login on that host."),
  ],
  ["Path to the OpenCode binary.", msg("Path to the OpenCode binary.")],
  [
    "Leave blank to let T3 Code spawn the server when needed.",
    msg("Leave blank to let T3 Code spawn the server when needed."),
  ],
  ["Stored separately on the host.", msg("Stored separately on the host.")],
  ["Path to the Pi coding agent binary.", msg("Path to the Pi coding agent binary.")],
  [
    "Additional CLI arguments passed to pi --mode rpc on session start.",
    msg("Additional CLI arguments passed to pi --mode rpc on session start."),
  ],
  [
    "Scoped to one repository, project, or workspace. Create it in that item's Bitbucket settings.",
    msg(
      "Scoped to one repository, project, or workspace. Create it in that item's Bitbucket settings.",
    ),
  ],
  [
    "With an API token instead of an access token.",
    msg("With an API token instead of an access token."),
  ],
  [
    "Reaches every repository your Atlassian account can. Give it read and write access to repositories and pull requests, plus read:user:bitbucket and read:workspace:bitbucket.",
    msg(
      "Reaches every repository your Atlassian account can. Give it read and write access to repositories and pull requests, plus read:user:bitbucket and read:workspace:bitbucket.",
    ),
  ],
  [
    "A git.cafe token, used before CAFE_TOKEN and the cafe login, so GitCafe works without the CLI signed in.",
    msg(
      "A git.cafe token, used before CAFE_TOKEN and the cafe login, so GitCafe works without the CLI signed in.",
    ),
  ],
  ["e.g. --chrome", msg("e.g. --chrome")],
  ["e.g. 300000", msg("e.g. 300000")],
  ["Optional", msg({ context: "placeholder of an optional settings field" })`Optional`],
  ["Automatic", msg({ context: "placeholder, chosen automatically when empty" })`Automatic`],
  ["Registry default", msg("Registry default")],
  ["When you return", msg("When you return")],
  ["Before the cache expires (beta)", msg("Before the cache expires (beta)")],
  ["Never", msg({ context: "option, never compact idle threads" })`Never`],
  ["Use default", msg("Use default")],
  ["Google account", msg("Google account")],
  ["Gemini API key", msg("Gemini API key")],
  ["Local command", msg("Local command")],
]);

function packageFieldText(text: string, resolve: MessageResolver): string {
  const entry = PACKAGE_FIELD_TEXT.get(text);
  return entry === undefined ? text : resolve(entry);
}

function fieldAcceptsString(
  fieldSchema: ProviderClientDefinition["settingsSchema"]["fields"][string],
) {
  const decode = Schema.decodeUnknownOption(fieldSchema as Schema.Decoder<unknown>);
  return (value: string) => Option.isSome(decode(value));
}

export function deriveProviderSettingsFields(
  definition: SettingsFormDefinition,
  value?: unknown,
  resolve: MessageResolver = m,
  models?: ReadonlyArray<ProviderSettingsModelOption>,
): ReadonlyArray<ProviderSettingsFieldModel> {
  const isLocalAcp =
    definition.driverKind === "acpRegistry" &&
    readProviderConfigString(value, "source") === "local";
  return deriveSharedProviderSettingsFields(definition, { value, models }).flatMap((field) => {
    if (isLocalAcp && field.key !== "source" && field.key !== "commandPath") return [];
    const schema = definition.settingsSchema.fields[field.key]!;
    const isLocalExecutable = isLocalAcp && field.key === "commandPath";
    return [
      {
        ...field,
        label: isLocalExecutable
          ? resolve(msg("Executable"))
          : packageFieldText(field.label, resolve),
        ...(isLocalExecutable
          ? {
              description: resolve(msg("Executable name or path on this environment.")),
              placeholder: resolve(msg("e.g. dsh")),
            }
          : {
              ...(field.description === undefined
                ? {}
                : { description: packageFieldText(field.description, resolve) }),
              ...(field.placeholder === undefined
                ? {}
                : { placeholder: packageFieldText(field.placeholder, resolve) }),
            }),
        ...(isSecretSetting(schema) ? { secret: true } : {}),
        ...(acceptsSecretReference(schema) ? { acceptsSecretReference: true } : {}),
        ...(field.options === undefined
          ? {}
          : {
              options: field.options.map((option) => ({
                ...option,
                label: packageFieldText(option.label, resolve),
              })),
            }),
        accepts: fieldAcceptsString(schema),
      },
    ];
  });
}

let commandArgumentDraftId = 0;
/**
 * Editable rows seeded from a configured value. `seen` is the value the rows
 * were last reconciled against; `lastPublished` is what the rows last sent to
 * the owner, so its echo does not reseed rows (and drop their ids) mid-edit.
 */
export interface RowsDraft<V, R> {
  readonly rows: ReadonlyArray<R>;
  readonly seen: V;
  readonly lastPublished: V | undefined;
}

export function seedRowsDraft<V, R>(
  value: V,
  toRows: (value: V) => ReadonlyArray<R>,
): RowsDraft<V, R> {
  return { rows: toRows(value), seen: value, lastPublished: undefined };
}

/** Reseeds the rows when the configured value changes from outside this editor. */
export function reconcileRowsDraft<V, R>(
  draft: RowsDraft<V, R>,
  incoming: V,
  equal: (left: V, right: V) => boolean,
  toRows: (value: V) => ReadonlyArray<R>,
): RowsDraft<V, R> {
  if (draft.seen === incoming || equal(draft.seen, incoming)) return draft;
  const echo = draft.lastPublished !== undefined && equal(draft.lastPublished, incoming);
  return { rows: echo ? draft.rows : toRows(incoming), seen: incoming, lastPublished: undefined };
}

const makeCommandArgumentDraftRow = (value: string) => ({
  id: `provider-argument-${commandArgumentDraftId++}`,
  value,
});

const toCommandArgumentRows = (args: ReadonlyArray<string>) =>
  args.map(makeCommandArgumentDraftRow);

function commandArgumentsEqual(left: ReadonlyArray<string>, right: ReadonlyArray<string>) {
  return left.length === right.length && left.every((argument, index) => argument === right[index]);
}

function configuredCommandArgs(value: ProviderSettingsFormProps["value"]) {
  const configured =
    value !== null && typeof value === "object"
      ? (value as Record<string, unknown>).commandArgs
      : undefined;
  return Array.isArray(configured)
    ? configured.filter((argument): argument is string => typeof argument === "string")
    : [];
}

function ProviderCommandArguments({
  value,
  onChange,
  managedReason,
}: Pick<ProviderSettingsFormProps, "value" | "onChange"> & {
  readonly managedReason: string | undefined;
}) {
  const gt = useGT();
  const args = configuredCommandArgs(value);
  const [storedDraft, setDraft] = useState(() => seedRowsDraft(args, toCommandArgumentRows));
  const draft = reconcileRowsDraft(storedDraft, args, commandArgumentsEqual, toCommandArgumentRows);
  if (draft !== storedDraft) setDraft(draft);
  const rows = draft.rows;

  const updateArguments = (nextRows: typeof rows) => {
    const next = nextRows.map((row) => row.value);
    setDraft({ rows: nextRows, seen: draft.seen, lastPublished: next });
    const config =
      value !== null && typeof value === "object" ? { ...(value as Record<string, unknown>) } : {};
    onChange({ ...config, commandArgs: next });
  };

  return (
    <SettingsRow
      title={gt`Arguments`}
      description={gt`One literal argument per row, in launch order.`}
      managed={managedReason}
      control={
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => updateArguments([...rows, makeCommandArgumentDraftRow("")])}
        >
          <PlusIcon />
          <T>Add argument</T>
        </Button>
      }
    >
      {rows.length > 0 ? (
        <div className="mt-3 min-w-0 space-y-2 pb-2">
          {rows.map((argument, index) =>
            managedReason !== undefined ? (
              <code key={argument.id} className="block min-w-0 truncate text-xs">
                {argument.value}
              </code>
            ) : (
              <div key={argument.id} className="flex min-w-0 items-center gap-1.5">
                <DraftInput
                  size="sm"
                  font="mono"
                  value={argument.value}
                  onCommit={(next) =>
                    updateArguments(
                      rows.map((current) =>
                        current.id === argument.id ? { ...current, value: next } : current,
                      ),
                    )
                  }
                  aria-label={gt`Argument ${{ number: index + 1 }}`}
                  spellCheck={false}
                />
                <Button
                  type="button"
                  size="icon-micro"
                  variant="ghost-destructive"
                  onClick={() =>
                    updateArguments(rows.filter((current) => current.id !== argument.id))
                  }
                  aria-label={gt`Remove argument ${{ number: index + 1 }}`}
                >
                  <XIcon />
                </Button>
              </div>
            ),
          )}
        </div>
      ) : null}
    </SettingsRow>
  );
}

function readProviderConfigString(config: unknown, key: string, fallback = ""): string {
  if (config === null || typeof config !== "object") return fallback;
  const value = (config as Record<string, unknown>)[key];
  return typeof value === "string" ? value : fallback;
}

function readProviderConfigBoolean(config: unknown, key: string, defaultValue = false): boolean {
  if (config === null || typeof config !== "object") return defaultValue;
  const value = (config as Record<string, unknown>)[key];
  return typeof value === "boolean" ? value : defaultValue;
}

export function nextProviderConfigWithFieldValue(
  config: unknown,
  field: ProviderSettingsFieldModel,
  value: ProviderSettingsFieldValue | SecretReference,
): Record<string, unknown> | undefined {
  if (isSecretReference(value)) {
    return { ...(config !== null && typeof config === "object" ? config : {}), [field.key]: value };
  }

  if (typeof value === "string" && value.trim().length > 0 && field.accepts?.(value) === false) {
    return config !== null && typeof config === "object" ? { ...config } : undefined;
  }
  return updateSharedProviderConfig(config, field, value);
}

interface ProviderSettingsFormProps {
  readonly definition: SettingsFormDefinition;
  readonly models?: ReadonlyArray<ProviderSettingsModelOption> | undefined;
  readonly value: unknown;
  readonly idPrefix: string;
  readonly variant: "card" | "dialog" | "settings";
  readonly onChange: (nextConfig: Record<string, unknown> | undefined) => void;
  /** Config keys an administrator's policy pins, shown inert with the reason. */
  readonly managed?: { readonly keys: ReadonlySet<string>; readonly reason: string } | undefined;
  /** Where the secret providers offered for `SettingsSecretValue` fields are configured. */
  readonly environmentId?: EnvironmentId | undefined;
}

function SecretSettingsControl({
  field,
  value,
  inputId,
  descriptionId,
  environmentId,
  onChange,
}: {
  readonly field: ProviderSettingsFieldModel;
  readonly value: unknown;
  readonly inputId: string;
  readonly descriptionId: string | undefined;
  readonly environmentId: EnvironmentId;
  readonly onChange: ProviderSettingsFormProps["onChange"];
}) {
  const gt = useGT();
  const sources = useSecretSources(environmentId);
  const saved =
    value !== null && typeof value === "object"
      ? (value as Record<string, unknown>)[field.key]
      : undefined;
  const reference = isSecretReference(saved) ? saved : undefined;
  const configured = reference !== undefined || (typeof saved === "string" && saved.length > 0);
  return (
    <div className="flex w-full min-w-0 items-start gap-2 @min-[32rem]/settings-row:w-80">
      <SecretSourceInput
        id={inputId}
        aria-describedby={descriptionId}
        aria-label={field.label}
        size="sm"
        className="min-w-0 flex-1"
        value={reference ?? ""}
        configured={reference === undefined && configured}
        sources={sources}
        environmentId={environmentId}
        onCommit={(next) => onChange(nextProviderConfigWithFieldValue(value, field, next))}
        onSecretChange={(secret) =>
          onChange(nextProviderConfigWithFieldValue(value, field, secret ?? ""))
        }
      />
      {configured ? (
        <Button
          type="button"
          size="icon-sm"
          variant="ghost-destructive"
          onClick={() => onChange(nextProviderConfigWithFieldValue(value, field, ""))}
          aria-label={gt`Clear ${{ field: field.label }}`}
        >
          <XIcon className="size-3.5" />
        </Button>
      ) : null}
    </div>
  );
}

function ProviderSettingsSelect({
  field,
  value,
  inputId,
  size,
  className,
  onChange,
}: {
  readonly field: ProviderSettingsFieldModel;
  readonly value: unknown;
  readonly inputId: string;
  readonly size: "sm" | "xs";
  readonly className?: string | undefined;
  readonly onChange: ProviderSettingsFormProps["onChange"];
}) {
  const options = field.options ?? [];
  const fallback = options[0]?.value ?? "";
  const current = readProviderConfigString(value, field.key) || options[0]?.value || "";
  const label = options.find((option) => option.value === current)?.label ?? current;
  return (
    <Select
      value={current}
      onValueChange={(next) => {
        if (typeof next !== "string") return;
        onChange(nextProviderConfigWithFieldValue(value, field, next === fallback ? "" : next));
      }}
    >
      <SelectTrigger id={inputId} size={size} className={className} aria-label={field.label}>
        <SelectValue>{label}</SelectValue>
      </SelectTrigger>
      <SelectPopup align="start" alignItemWithTrigger={false}>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}

function ProviderSettingsTextInput({
  field,
  value,
  inputId,
  descriptionId,
  onChange,
}: {
  readonly field: ProviderSettingsFieldModel;
  readonly value: unknown;
  readonly inputId: string;
  readonly descriptionId: string | undefined;
  readonly onChange: ProviderSettingsFormProps["onChange"];
}) {
  const persisted = readProviderConfigString(value, field.key);
  const [rejectedState, setRejectedState] = useState<{
    readonly persisted: string;
    readonly value: string;
  } | null>(null);
  const rejected =
    rejectedState !== null && rejectedState.persisted === persisted ? rejectedState.value : null;
  if (rejectedState !== null && rejected === null) {
    setRejectedState(null);
  }
  return (
    <div className="flex w-full min-w-0 flex-col gap-1 @min-[32rem]/settings-row:w-56">
      <DraftInput
        id={inputId}
        aria-describedby={descriptionId}
        size="sm"
        className="w-full max-w-full"
        type={field.control === "password" ? "password" : undefined}
        autoComplete={field.control === "password" ? "off" : undefined}
        value={rejected ?? persisted}
        placeholder={field.placeholder}
        onCommit={(next) => {
          const clears = field.clearWhenEmpty === "omit" && next.trim().length === 0;
          if (!clears && field.accepts?.(next) === false) {
            setRejectedState({ persisted, value: next });
            return;
          }
          setRejectedState(null);
          onChange(nextProviderConfigWithFieldValue(value, field, next));
        }}
        aria-invalid={rejected !== null || undefined}
        spellCheck={false}
      />
      {rejected !== null ? (
        <p className="text-2xs text-destructive">
          <T>Enter a valid value. It was not saved.</T>
        </p>
      ) : null}
    </div>
  );
}

function FieldFrame(props: {
  readonly variant: ProviderSettingsFormProps["variant"];
  readonly children: ReactNode;
}) {
  if (props.variant === "card") {
    return <div>{props.children}</div>;
  }
  return <div className="grid gap-1.5">{props.children}</div>;
}

interface ProviderSettingsFieldRowProps {
  readonly field: ProviderSettingsFieldModel;
  readonly value: unknown;
  readonly idPrefix: string;
  readonly variant: ProviderSettingsFormProps["variant"];
  readonly onChange: ProviderSettingsFormProps["onChange"];
  readonly managedReason?: string | undefined;
  readonly environmentId: EnvironmentId | undefined;
}

function ProviderSettingsFieldRow({
  field,
  value,
  idPrefix,
  variant,
  onChange,
  managedReason,
  environmentId,
}: ProviderSettingsFieldRowProps) {
  const gt = useGT();
  const inputId = `${idPrefix}-${field.key}`;
  const descriptionClassName =
    variant === "dialog"
      ? "text-2xs text-muted-foreground"
      : "mt-1 block text-xs text-muted-foreground";
  const label = <span className="text-xs font-medium text-foreground">{field.label}</span>;
  const description = field.description ? (
    <span className={descriptionClassName}>{field.description}</span>
  ) : null;

  if (
    field.control === "number" ||
    field.control === "ordered-string-list" ||
    (field.control === "select" && field.allowCustomValue)
  ) {
    const control = (
      <ProviderSettingsFieldControl
        field={field}
        value={value}
        idPrefix={idPrefix}
        variant={variant}
        onChange={onChange}
        environmentId={environmentId}
      />
    );
    return variant === "settings" ? (
      <SettingsRow
        title={field.label}
        description={field.description}
        control={control}
        managed={managedReason}
      />
    ) : (
      <FieldFrame variant={variant}>
        <label htmlFor={inputId}>{label}</label>
        {control}
        {description}
      </FieldFrame>
    );
  }

  if (variant === "settings") {
    const descriptionId = field.description ? `${inputId}-description` : undefined;
    const secretConfigured =
      field.secret === true && readProviderConfigString(value, field.key).length > 0;
    const control =
      field.control === "switch" ? (
        <Switch
          checked={readProviderConfigBoolean(value, field.key, field.defaultBooleanValue)}
          onCheckedChange={(checked) =>
            onChange(nextProviderConfigWithFieldValue(value, field, Boolean(checked)))
          }
          aria-label={field.label}
          aria-describedby={descriptionId}
        />
      ) : field.control === "select" ? (
        <ProviderSettingsSelect
          field={field}
          value={value}
          inputId={inputId}
          size="sm"
          className="w-full max-w-full @min-[32rem]/settings-row:w-56"
          onChange={onChange}
        />
      ) : field.control === "textarea" ? (
        <Textarea
          id={inputId}
          aria-describedby={descriptionId}
          className="w-full max-w-full @min-[32rem]/settings-row:w-[min(24rem,50cqw)]"
          value={readProviderConfigString(value, field.key)}
          onChange={(event) =>
            onChange(nextProviderConfigWithFieldValue(value, field, event.target.value))
          }
          placeholder={field.placeholder}
          spellCheck={false}
        />
      ) : field.acceptsSecretReference && environmentId !== undefined ? (
        <SecretSettingsControl
          field={field}
          value={value}
          inputId={inputId}
          descriptionId={descriptionId}
          environmentId={environmentId}
          onChange={onChange}
        />
      ) : field.secret ? (
        <div className="flex w-full min-w-0 items-center gap-2 @min-[32rem]/settings-row:w-56">
          <SecretInput
            id={inputId}
            aria-describedby={descriptionId}
            size="sm"
            className="min-w-0 flex-1"
            configured={secretConfigured}
            value=""
            onCommit={(next) => onChange(nextProviderConfigWithFieldValue(value, field, next))}
          />
          {secretConfigured ? (
            <Button
              type="button"
              size="icon-sm"
              variant="ghost-destructive"
              onClick={() => onChange(nextProviderConfigWithFieldValue(value, field, ""))}
              aria-label={gt`Clear ${{ field: field.label }}`}
            >
              <XIcon className="size-3.5" />
            </Button>
          ) : null}
        </div>
      ) : (
        <ProviderSettingsTextInput
          field={field}
          value={value}
          inputId={inputId}
          descriptionId={descriptionId}
          onChange={onChange}
        />
      );

    return (
      <SettingsRow
        title={
          field.control === "switch" ? field.label : <label htmlFor={inputId}>{field.label}</label>
        }
        description={
          field.description ? <span id={descriptionId}>{field.description}</span> : undefined
        }
        control={control}
        managed={managedReason}
      />
    );
  }

  if (field.control === "switch") {
    return (
      <FieldFrame variant={variant}>
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            {label}
            {description}
          </div>
          <Switch
            checked={readProviderConfigBoolean(value, field.key, field.defaultBooleanValue)}
            onCheckedChange={(checked) =>
              onChange(nextProviderConfigWithFieldValue(value, field, Boolean(checked)))
            }
            aria-label={field.label}
          />
        </div>
      </FieldFrame>
    );
  }

  if (field.control === "select") {
    return (
      <FieldFrame variant={variant}>
        <label htmlFor={inputId} className={cn(variant === "card" && "block")}>
          {label}
          <ProviderSettingsSelect
            field={field}
            value={value}
            inputId={inputId}
            size="sm"
            className={cn("w-full", variant === "card" && "mt-1.5")}
            onChange={onChange}
          />
          {description}
        </label>
      </FieldFrame>
    );
  }

  if (field.control === "textarea") {
    return (
      <FieldFrame variant={variant}>
        <label htmlFor={inputId} className={cn(variant === "card" && "block")}>
          {label}
          <Textarea
            id={inputId}
            className={cn(variant === "card" && "mt-1.5")}
            value={readProviderConfigString(value, field.key)}
            onChange={(event) =>
              onChange(nextProviderConfigWithFieldValue(value, field, event.target.value))
            }
            placeholder={field.placeholder}
            spellCheck={false}
          />
          {description}
        </label>
      </FieldFrame>
    );
  }

  const type = field.control === "password" ? "password" : undefined;
  const BufferedInput = field.secret ? SecretInput : DraftInput;
  const ControlledInput = field.secret ? SecretInput : Input;
  return (
    <FieldFrame variant={variant}>
      <label htmlFor={inputId} className={cn(variant === "card" && "block")}>
        {label}
        {variant === "card" ? (
          <BufferedInput
            id={inputId}
            size="sm"
            className="mt-1.5"
            type={field.secret ? undefined : type}
            autoComplete={!field.secret && field.control === "password" ? "off" : undefined}
            value={readProviderConfigString(value, field.key)}
            onCommit={(next) => onChange(nextProviderConfigWithFieldValue(value, field, next))}
            placeholder={field.placeholder}
            spellCheck={false}
          />
        ) : (
          <ControlledInput
            id={inputId}
            type={field.secret ? undefined : type}
            autoComplete={!field.secret && field.control === "password" ? "off" : undefined}
            value={readProviderConfigString(value, field.key)}
            onChange={(event) =>
              onChange(nextProviderConfigWithFieldValue(value, field, event.target.value))
            }
            placeholder={field.placeholder}
            spellCheck={false}
          />
        )}
        {description}
      </label>
    </FieldFrame>
  );
}

export function ProviderSettingsForm({
  definition,
  models,
  value,
  idPrefix,
  variant,
  onChange,
  managed,
  environmentId,
}: ProviderSettingsFormProps) {
  const resolve = useMessages();
  const fields = deriveProviderSettingsFields(definition, value ?? {}, resolve, models);
  const isLocalAcp =
    definition.driverKind === "acpRegistry" &&
    readProviderConfigString(value, "source") === "local";

  if (fields.length === 0) {
    return null;
  }

  return (
    <>
      {fields.map((field) => (
        <ProviderSettingsFieldRow
          key={field.key}
          field={field}
          value={value}
          idPrefix={idPrefix}
          variant={variant}
          onChange={onChange}
          managedReason={managed?.keys.has(field.key) ? managed.reason : undefined}
          environmentId={environmentId}
        />
      ))}
      {isLocalAcp ? (
        <ProviderCommandArguments
          value={value}
          onChange={onChange}
          managedReason={managed?.keys.has("commandArgs") ? managed.reason : undefined}
        />
      ) : null}
    </>
  );
}

function OrderedStringListInput(props: {
  readonly id: string;
  readonly className?: string | undefined;
  readonly value: string;
  readonly placeholder?: string | undefined;
  readonly onCommit: (next: string) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const displayedValue = draft ?? props.value;

  return (
    <Textarea
      id={props.id}
      className={props.className}
      value={displayedValue}
      placeholder={props.placeholder}
      spellCheck={false}
      onFocus={() => setDraft(props.value)}
      onChange={(event) => setDraft(event.currentTarget.value)}
      onBlur={() => {
        const next = draft ?? props.value;
        setDraft(null);
        if (next !== props.value) props.onCommit(next);
      }}
    />
  );
}

function ProviderSettingsFieldControl({
  field,
  value,
  idPrefix,
  variant,
  onChange,
}: ProviderSettingsFieldRowProps) {
  const id = `${idPrefix}-${field.key}`;
  const gt = useGT();
  const commit = (next: string | boolean | number | ReadonlyArray<string> | undefined) =>
    onChange(nextProviderConfigWithFieldValue(value, field, next));
  if (field.control === "switch")
    return (
      <Switch
        id={id}
        aria-label={field.label}
        checked={readProviderConfigBoolean(value, field.key, field.defaultBooleanValue)}
        onCheckedChange={(checked) => commit(Boolean(checked))}
      />
    );
  if (field.control === "select") {
    const selected = readProviderConfigString(value, field.key, field.defaultStringValue);
    if (field.allowCustomValue) {
      const inputProps = {
        id,
        list: `${id}-options`,
        value: selected,
        placeholder: field.placeholder,
        spellCheck: false,
        "aria-label": field.label,
      };
      return (
        <>
          {variant === "dialog" ? (
            <Input {...inputProps} onChange={(event) => commit(event.currentTarget.value)} />
          ) : (
            <DraftInput {...inputProps} onCommit={commit} />
          )}
          <datalist id={`${id}-options`}>
            {field.options?.map((option) => (
              <option key={option.value} value={option.value} label={option.label} />
            ))}
          </datalist>
        </>
      );
    }
    const selectedOption = field.options?.find((option) => option.value === selected);
    const placeholder = field.disabled
      ? "Loading options…"
      : field.options?.length === 0
        ? "No options available"
        : (field.placeholder ?? "Select an option");
    return (
      <Select
        value={selected || null}
        disabled={field.disabled || field.options?.length === 0}
        onValueChange={(next) => commit(next ?? "")}
      >
        <SelectTrigger id={id} aria-label={field.label}>
          <SelectValue>{selectedOption?.label ?? placeholder}</SelectValue>
        </SelectTrigger>
        <SelectPopup>
          {field.options?.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              <span className="grid min-w-0 gap-0.5">
                <span className="truncate">{option.label}</span>
                {option.description ? (
                  <span className="truncate text-xs text-muted-foreground">
                    {option.description}
                  </span>
                ) : null}
              </span>
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
    );
  }
  if (field.control === "number")
    return (
      <NumberField
        id={id}
        value={readProviderConfigNumber(value, field.key, field.defaultNumberValue)}
        min={field.min}
        max={field.max}
        step={field.step}
        onValueChange={(next) => commit(typeof next === "number" ? next : undefined)}
      >
        <NumberFieldGroup>
          <NumberFieldDecrement aria-label={gt`Decrease ${{ field: field.label }}`} />
          <NumberFieldInput aria-label={field.label} placeholder={field.placeholder} />
          <NumberFieldIncrement aria-label={gt`Increase ${{ field: field.label }}`} />
        </NumberFieldGroup>
      </NumberField>
    );
  if (field.control === "ordered-string-list")
    return (
      <OrderedStringListInput
        id={id}
        value={readProviderConfigStringArray(value, field.key, field.defaultStringArrayValue).join(
          "\n",
        )}
        placeholder={field.placeholder}
        onCommit={(next) => commit(next.split(/\r?\n/u))}
      />
    );
  const text = readProviderConfigString(value, field.key, field.defaultStringValue);
  if (field.control === "textarea")
    return (
      <Textarea
        id={id}
        value={text}
        onChange={(event) => commit(event.currentTarget.value)}
        placeholder={field.placeholder}
        spellCheck={false}
      />
    );
  const type = field.control === "password" ? "password" : undefined;
  const autoComplete = type === "password" ? "off" : undefined;
  return variant === "dialog" ? (
    <Input
      id={id}

      type={type}
      autoComplete={autoComplete}
      value={text}
      onChange={(event) => commit(event.currentTarget.value)}
      placeholder={field.placeholder}
      spellCheck={false}
    />
  ) : (
    <DraftInput
      id={id}
      type={type}
      autoComplete={autoComplete}
      value={text}
      onCommit={commit}
      placeholder={field.placeholder}
      spellCheck={false}
    />
  );
}
