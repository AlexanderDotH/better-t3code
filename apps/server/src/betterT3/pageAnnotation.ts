import {
  DesktopPreviewAnnotationThemeSchema,
  DesktopPreviewAnnotationVoiceConfigSchema,
  DesktopPreviewAnnotationVoiceEventSchema,
  DesktopPreviewAnnotationVoiceStateSchema,
  PreviewAnnotationPayloadSchema,
  PreviewAnnotationRectSchema,
  PreviewAnnotationSubmissionSchema,
  type PreviewAnnotationSubmissionResult,
  type PreviewPickElementInput,
  type PreviewPickElementResult,
} from "@t3tools/contracts";
import { redactPreviewDocumentAssetTokens } from "@t3tools/shared/composerContextReferences";
import {
  buildPickedElementPayload,
  type PickedElementContext,
} from "@t3tools/shared/pickedElement";
import { constVoid } from "effect/Function";
import * as Schema from "effect/Schema";
import type { CDPSession, Page } from "playwright-core";

import { PICK_ELEMENT_SCRIPT } from "../preview/PickElementScript.ts";
import { captureViewport } from "../preview/ServerBrowserPage.ts";
import { streamAnnotationScript } from "../preview/StreamAnnotation.generated.ts";

export const pickElementAt = async (
  page: Page,
  point: Pick<PreviewPickElementInput, "x" | "y">,
): Promise<PreviewPickElementResult> => {
  const picked = await page.evaluate<{
    capture: Parameters<typeof buildPickedElementPayload>[0];
    context: PickedElementContext;
    rect: NonNullable<PreviewPickElementResult>["rect"];
  } | null>(`(${PICK_ELEMENT_SCRIPT})(${JSON.stringify(point)})`);
  return picked === null
    ? null
    : { element: buildPickedElementPayload(picked.capture, picked.context), rect: picked.rect };
};

const decodePick = Schema.decodeUnknownSync(
  Schema.Struct({
    annotation: PreviewAnnotationPayloadSchema,
    rect: PreviewAnnotationRectSchema,
    submission: PreviewAnnotationSubmissionSchema,
  }),
);
const decodeVoice = Schema.decodeUnknownSync(DesktopPreviewAnnotationVoiceEventSchema);
const decodeVoiceState = Schema.decodeUnknownSync(DesktopPreviewAnnotationVoiceStateSchema);
const decodeStart = Schema.decodeUnknownSync(
  Schema.Struct({
    theme: DesktopPreviewAnnotationThemeSchema,
    enabled: Schema.Boolean,
    voice: Schema.optional(DesktopPreviewAnnotationVoiceConfigSchema),
  }),
);

const captureAnnotation = async (
  session: CDPSession,
  rect: typeof PreviewAnnotationRectSchema.Type,
) => {
  const { cssVisualViewport: viewport } = await session.send("Page.getLayoutMetrics");
  const x = Math.max(0, Math.floor(rect.x));
  const y = Math.max(0, Math.floor(rect.y));
  const width = Math.min(viewport.clientWidth, Math.ceil(rect.x + rect.width)) - x;
  const height = Math.min(viewport.clientHeight, Math.ceil(rect.y + rect.height)) - y;
  if (width <= 0 || height <= 0) return null;
  const data = await captureViewport(session, {
    format: "png",
    clip: { x: x + viewport.pageX, y: y + viewport.pageY, width, height, scale: 1 },
  });
  const png = Buffer.from(data.slice(0, 32), "base64");
  if (png.length < 24 || data.length > 6 * 1024 * 1024) return null;
  return {
    dataUrl: "data:image/png;base64," + data,
    width: png.readUInt32BE(16),
    height: png.readUInt32BE(20),
    cropRect: rect,
  };
};

const annotationWorld = "t3-document-annotation";

export async function installAnnotation(session: CDPSession) {
  // Register before page scripts, so capture listeners cannot read keys typed in the editor.
  await session.send("Page.addScriptToEvaluateOnNewDocument", {
    worldName: annotationWorld,
    source: `if (window === window.top) { ${streamAnnotationScript} }`,
    runImmediately: true,
  });
}

export async function beginAnnotation(session: CDPSession, input: unknown) {
  const { theme, enabled, voice } = decodeStart(input);
  const { frameTree } = await session.send("Page.getFrameTree");
  const { executionContextId } = await session.send("Page.createIsolatedWorld", {
    frameId: frameTree.frame.id,
    worldName: annotationWorld,
  });
  const { result } = await session.send("Runtime.callFunctionOn", {
    executionContextId,
    functionDeclaration:
      "function(theme, enabled, voice) { return streamAnnotation.start(theme, enabled, voice); }",
    arguments: [{ value: theme }, { value: enabled }, { value: voice }],
  });
  const objectId = result.objectId;
  if (!objectId || result.subtype === "error") throw new Error("Annotation overlay unavailable");
  const call = async (
    method: "next" | "enabled" | "voice" | "close",
    value?: unknown,
  ): Promise<unknown> => {
    const response = await session.send("Runtime.callFunctionOn", {
      objectId,
      functionDeclaration: `function(value) { return this.${method}(value); }`,
      arguments: [{ value }],
      returnByValue: true,
      awaitPromise: true,
    });
    if (response.exceptionDetails) throw new Error("Annotation overlay closed");
    return response.result.value;
  };
  return {
    enabled: (value: boolean) => call("enabled", value),
    voice: (value: unknown) => call("voice", decodeVoiceState(value)),
    async close() {
      await call("close").catch(constVoid);
      await session.send("Runtime.releaseObject", { objectId }).catch(constVoid);
    },
    async read(
      onVoice: (event: typeof DesktopPreviewAnnotationVoiceEventSchema.Type) => void,
    ): Promise<PreviewAnnotationSubmissionResult | null> {
      for (;;) {
        const message = await call("next");
        if (!message || typeof message !== "object") return null;
        if ("event" in message) {
          const event = decodeVoice(message.event);
          if (voice && event.sessionId === voice.sessionId) onVoice(event);
          continue;
        }
        const token = URL.parse(frameTree.frame.url)?.pathname.match(
          /\/api\/assets\/([\w-]+\.[\w-]{43})\//,
        )?.[1];
        const safe = JSON.stringify(message, (_key, value: unknown) =>
          typeof value !== "string"
            ? value
            : redactPreviewDocumentAssetTokens(
                token ? value.replaceAll(token, "[redacted]") : value,
              ),
        );
        const { annotation, rect, submission } = decodePick(JSON.parse(safe));
        const screenshot = await captureAnnotation(session, rect).catch(() => null);
        return screenshot
          ? { annotation: { ...annotation, screenshot }, submission }
          : { annotation, submission, screenshotFailed: true };
      }
    },
  };
}
