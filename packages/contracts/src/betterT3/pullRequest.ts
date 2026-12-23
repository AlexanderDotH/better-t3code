import * as Schema from "effect/Schema";
import { PositiveInt } from "../baseSchemas.ts";
import { SourceControlProviderKind } from "../sourceControl.ts";
import { PullRequestCheck, PullRequestRef } from "../pullRequest.ts";

export const PULL_REQUEST_CHECK_LOG_MAX_BYTES = 256 * 1024;

export const PullRequestCheckLogInput = Schema.Struct({
  ...PullRequestRef.fields,
  checkId: PositiveInt,
});
export type PullRequestCheckLogInput = typeof PullRequestCheckLogInput.Type;

export const PullRequestCheckLog = Schema.Struct({
  check: PullRequestCheck,
  text: Schema.String,
  /** The response contains the newest output, not the beginning of a large log. */
  truncated: Schema.Boolean,
  complete: Schema.Boolean,
});
export type PullRequestCheckLog = typeof PullRequestCheckLog.Type;

export function pullRequestHostOf(
  identity:
    | {
        readonly canonicalKey?: string | undefined;
        readonly locator?: { readonly remoteUrl: string } | undefined;
      }
    | null
    | undefined,
  kind: SourceControlProviderKind,
): string {
  if (kind === "forgejo") {
    try {
      const remote = new URL(identity?.locator?.remoteUrl ?? "");
      if (remote.protocol === "http:" || remote.protocol === "https:")
        return remote.host.toLowerCase();
    } catch {
      // SSH remotes retain their canonical host; the CLI resolves their web endpoint.
    }
  }
  const host = identity?.canonicalKey?.split("/")[0]?.trim();
  return host === undefined || host.length === 0 ? kind : host.toLowerCase();
}
