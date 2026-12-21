import * as Schema from "effect/Schema";
import { ProjectId, ThreadId } from "./baseSchemas.ts";

const short = Schema.String.check(Schema.isMaxLength(512));
const args = Schema.Record(Schema.String, Schema.Unknown);
export const ExtensionManifest = Schema.Struct({
  apiVersion: Schema.Literal(1),
  title: short,
  entry: short,
  permissions: Schema.Array(short),
  contributes: Schema.Array(short),
  actions: Schema.Array(
    Schema.Struct({
      id: short,
      title: short,
      kind: Schema.Literals(["read", "check", "write", "local"]),
      requiresInput: Schema.optionalKey(Schema.Boolean),
      agent: Schema.optionalKey(Schema.Boolean),
      shortcut: Schema.optionalKey(short),
      description: Schema.optionalKey(short),
      /** JSON Schema describing the action's arguments for clients. */
      input: Schema.optionalKey(args),
    }),
  ),
});
export type ExtensionManifest = typeof ExtensionManifest.Type;
const gitSourceFields = {
  label: short,
  url: Schema.String.check(Schema.isMaxLength(2048)),
  branch: Schema.optionalKey(short),
  directory: Schema.optionalKey(short),
  autoSync: Schema.Boolean,
  paused: Schema.Boolean,
};
export const GitExtensionSourceInput = Schema.Struct({
  ...gitSourceFields,
  id: Schema.optionalKey(short),
});
export type GitExtensionSourceInput = typeof GitExtensionSourceInput.Type;
export const GitExtensionSource = Schema.Struct({
  ...gitSourceFields,
  id: short,
  commit: Schema.optionalKey(short),
  lastSync: Schema.optionalKey(short),
  error: Schema.optionalKey(Schema.String),
  count: Schema.Int,
  syncing: Schema.Boolean,
  warnings: Schema.Array(Schema.String),
});
export type GitExtensionSource = typeof GitExtensionSource.Type;
export const GitExtensionMetadata = Schema.Struct({
  label: short,
  url: Schema.String,
  commit: short,
  path: Schema.String,
  title: short,
  tags: Schema.Array(short),
  category: Schema.optionalKey(short),
  icon: Schema.optionalKey(Schema.String),
  previewImage: Schema.optionalKey(Schema.String),
  homepage: Schema.optionalKey(Schema.String),
  changelog: Schema.optionalKey(Schema.String),
  description: Schema.optionalKey(Schema.String),
  publisher: Schema.optionalKey(short),
});
export type GitExtensionMetadata = typeof GitExtensionMetadata.Type;
export const ExtensionPackage = Schema.Struct({
  name: short,
  version: short,
  description: Schema.String,
  publisher: Schema.String,
  source: Schema.String,
  digest: short,
  git: Schema.optionalKey(GitExtensionMetadata),
  history: Schema.Array(short),
  manifest: ExtensionManifest,
  preview: Schema.optionalKey(Schema.String),
  update: Schema.optionalKey(short),
});
export type ExtensionPackage = typeof ExtensionPackage.Type;
const presentation = {
  title: Schema.optionalKey(short),
  steps: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        label: short,
        state: Schema.Literals(["done", "pending", "failed", "skipped", "active"]),
      }),
    ),
  ),
  detail: Schema.optionalKey(Schema.String),
  html: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(500000))),
};
/** What a running action shows in the chat before it returns. */
export const ExtensionProgress = Schema.Struct(presentation);
export type ExtensionProgress = typeof ExtensionProgress.Type;
export const ExtensionResponse = Schema.Struct({
  ...presentation,
  /** Work the extension observed outside a host-run action, such as a CLI an agent started. */
  busy: Schema.optionalKey(Schema.Boolean),
  context: Schema.optionalKey(Schema.String),
  result: Schema.optionalKey(Schema.Unknown),
  confirmation: Schema.optionalKey(Schema.String),
  fingerprint: Schema.optionalKey(Schema.String),
  storage: Schema.optionalKey(
    Schema.Struct({
      chat: Schema.optionalKey(args),
      project: Schema.optionalKey(args),
      global: Schema.optionalKey(args),
    }),
  ),
});
export type ExtensionResponse = typeof ExtensionResponse.Type;
export const ExtensionStatus = Schema.Struct({
  ...presentation,
  name: short,
  active: Schema.Boolean,
  trusted: Schema.Boolean,
  threads: Schema.Array(ThreadId),
  projects: Schema.optionalKey(Schema.Array(ProjectId)),
  error: Schema.optionalKey(Schema.String),
  progress: Schema.Array(Schema.String),
  busy: Schema.Boolean,
  pending: Schema.optionalKey(
    Schema.Struct({ token: short, confirmation: Schema.String, action: short }),
  ),
});
export type ExtensionStatus = typeof ExtensionStatus.Type;
export const ExtensionsSnapshot = Schema.Struct({
  gitSources: Schema.optionalKey(Schema.Array(GitExtensionSource)),
  packages: Schema.Array(ExtensionPackage),
  sources: Schema.Array(Schema.String),
  statuses: Schema.Array(ExtensionStatus),
});
export type ExtensionsSnapshot = typeof ExtensionsSnapshot.Type;
export const ExtensionsCommand = Schema.Struct({
  op: Schema.Literals([
    "search",
    "inspect",
    "gitTest",
    "gitSave",
    "gitSync",
    "gitRemove",
    "install",
    "uninstall",
    "sources",
    "activate",
    "deactivate",
    "refresh",
    "action",
    "approve",
    "reject",
  ]),
  threadId: Schema.optionalKey(ThreadId),
  /** With `activate` or `deactivate`: every root chat in the project. Needs extensions version 3. */
  projectId: Schema.optionalKey(ProjectId),
  name: Schema.optionalKey(short),
  digest: Schema.optionalKey(short),
  source: Schema.optionalKey(Schema.String),
  version: Schema.optionalKey(short),
  archive: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(10485760))),
  query: Schema.optionalKey(short),
  gitSource: Schema.optionalKey(GitExtensionSourceInput),
  gitId: Schema.optionalKey(short),
  commit: Schema.optionalKey(short),
  replaceSource: Schema.optionalKey(Schema.String),
  includeNpm: Schema.optionalKey(Schema.Boolean),
  sources: Schema.optionalKey(Schema.Array(Schema.String)),
  purge: Schema.optionalKey(Schema.Boolean),
  action: Schema.optionalKey(short),
  args: Schema.optionalKey(args),
  token: Schema.optionalKey(short),
});
export type ExtensionsCommand = typeof ExtensionsCommand.Type;
export const ExtensionsResult = Schema.Struct({
  packages: Schema.optionalKey(Schema.Array(ExtensionPackage)),
  result: Schema.optionalKey(Schema.Unknown),
  pending: Schema.optionalKey(Schema.Boolean),
});
export type ExtensionsResult = typeof ExtensionsResult.Type;
export class ExtensionsError extends Schema.TaggedError<ExtensionsError>()("ExtensionsError", {
  message: Schema.String,
}) {}
