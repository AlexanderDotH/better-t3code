import type { SecretRequestAnswerInput } from "@t3tools/contracts";
import { type M, mFallback, msg } from "gt-i18n";

import type {
  SecretRequestDisplay,
  SecretRequestItem,
  SecretRequestReply,
} from "../secretRequest.ts";

export const SECRET_REQUEST_APPROVAL_PROMPT = mFallback(msg("Approve this change?"));

export type BetterT3SecretRequestReply =
  | { readonly type: "save"; readonly secret: string }
  | { readonly type: "approve" };

type Confirmable = Pick<SecretRequestItem, "confirm">;

export const betterT3ApprovalNote = (item: Confirmable, resolve: M): string | undefined =>
  item.confirm === undefined
    ? undefined
    : resolve(
        msg(
          "Nothing secret is shown here. Approving lets the agent run 1Password on the server's computer",
        ),
      );

export function betterT3ApprovalDisplay(
  item: Pick<SecretRequestItem, "secretStatus" | "confirm">,
  visibility: "local" | "inherited" | "synthetic",
  resolve: M,
): SecretRequestDisplay | undefined {
  if (item.confirm === undefined) return undefined;
  if (item.secretStatus === "saved") {
    return { kind: "answered", outcome: "saved", label: resolve(msg("Approved")) };
  }
  return item.secretStatus === "pending" && visibility !== "local"
    ? {
        kind: "pending-elsewhere",
        label: resolve(msg("Waiting for approval in the original thread")),
      }
    : undefined;
}

export const isBetterT3SecretRequestReply = (
  answer: SecretRequestReply,
): answer is BetterT3SecretRequestReply => answer.type === "approve" || "secret" in answer;

/** An approval takes no value, and a value never answers an approval. */
export function betterT3SecretRequestAnswer(
  item: Pick<SecretRequestItem, "fields" | "confirm">,
  answer: SecretRequestReply,
  base: Pick<SecretRequestAnswerInput, "threadId" | "turnItemId">,
): SecretRequestAnswerInput | null {
  if (answer.type === "approve") {
    return item.confirm === undefined ? null : { ...base, answer: { type: "approve" } };
  }
  if (item.confirm !== undefined || !("secret" in answer)) return null;
  const secret = answer.secret.trim();
  return item.fields === undefined && secret.length > 0
    ? { ...base, answer: { type: "save", secret } }
    : null;
}
