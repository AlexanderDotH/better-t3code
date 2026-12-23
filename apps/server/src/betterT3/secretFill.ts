import { constVoid } from "effect/Function";
import * as Redacted from "effect/Redacted";
import type { Page } from "playwright-core";

import { ServerBrowserOperationError, targetLocator } from "../preview/ServerBrowserPage.ts";

const secretTargetRejected = () =>
  new ServerBrowserOperationError({
    tag: "PreviewAutomationTargetNotEditableError",
    message:
      "The secret was not filled: the target is not an enabled password field on one of the item's websites.",
  });

const frameHostAllowed = (url: string, allowedHosts: ReadonlyArray<string>) => {
  if (!URL.canParse(url)) return false;
  const { protocol, hostname } = new URL(url);
  if (protocol !== "http:" && protocol !== "https:") return false;
  const host = hostname.toLowerCase();
  return allowedHosts.some((allowed) => {
    const item = allowed.toLowerCase();
    return item !== "" && (host === item || host.endsWith(`.${item}`));
  });
};

/**
 * Fills a secret only into a field snapshots mask (DOTTED_SCRIPT's test), in a frame on one of the
 * item's hosts, so a page cannot have it typed into its own field. Errors are fixed text.
 */
export const fillSecret = async (
  page: Page,
  input: {
    readonly locator: string;
    readonly value: Redacted.Redacted<string>;
    readonly allowedHosts: ReadonlyArray<string>;
    readonly timeout: number;
  },
): Promise<void> => {
  // The checked node, not the locator: a locator would re-resolve in a document that replaced it.
  const handle = await Promise.resolve()
    .then(() =>
      targetLocator(page, { locator: input.locator })!.elementHandle({ timeout: input.timeout }),
    )
    .catch(() => null);
  if (handle === null) throw secretTargetRejected();
  try {
    const frame = await handle.ownerFrame().catch(() => null);
    if (frame === null || !frameHostAllowed(frame.url(), input.allowedHosts)) {
      throw secretTargetRejected();
    }
    const masked = await handle
      .evaluate((element) => {
        const field = element as unknown as {
          readonly localName: string;
          readonly type?: string;
          readonly disabled?: boolean;
          readonly readOnly?: boolean;
          readonly ownerDocument: {
            readonly defaultView: {
              getComputedStyle(element: unknown): { getPropertyValue(name: string): string };
            } | null;
          };
        };
        const nonText = [
          "button",
          "checkbox",
          "color",
          "file",
          "hidden",
          "image",
          "radio",
          "range",
          "reset",
          "submit",
        ];
        const textField =
          field.localName === "textarea" ||
          (field.localName === "input" && !nonText.includes(field.type ?? "text"));
        if (!textField || field.disabled || field.readOnly) return false;
        const dots = field.ownerDocument.defaultView
          ?.getComputedStyle(field)
          .getPropertyValue("-webkit-text-security");
        return field.type === "password" || (dots !== undefined && dots !== "none" && dots !== "");
      })
      .catch(() => false);
    if (!masked) throw secretTargetRejected();
    try {
      await handle.fill(Redacted.value(input.value), { timeout: input.timeout });
    } catch {
      throw new ServerBrowserOperationError({
        tag: "PreviewAutomationExecutionError",
        message: "The secret could not be filled into the field.",
      });
    }
  } finally {
    void handle.dispose().catch(constVoid);
  }
};
