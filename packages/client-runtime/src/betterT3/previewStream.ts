import * as Schema from "effect/Schema";
import {
  type DesktopPreviewAnnotationTheme,
  type DesktopPreviewAnnotationVoiceConfig,
  type DesktopPreviewAnnotationVoiceEvent,
  DesktopPreviewAnnotationVoiceEventSchema,
  type DesktopPreviewAnnotationVoiceState,
  type PreviewAnnotationSubmissionResult,
  PreviewAnnotationSubmissionResultSchema,
} from "@t3tools/contracts";
import type { PreviewStreamControl } from "../preview/serverBrowserStream.ts";

export const previewStreamControlLabelKey = (control: PreviewStreamControl | null) =>
  !control
    ? ("browser.stream.connecting" as const)
    : !control.canOperate
      ? ("browser.stream.readOnly" as const)
      : control.controller === "you"
        ? ("browser.stream.youControl" as const)
        : control.controller === "agent"
          ? ("browser.stream.agentControl" as const)
          : control.controller === "another-viewer"
            ? ("browser.stream.otherViewerControl" as const)
            : ("browser.stream.watching" as const);

export type BetterT3PreviewStreamInput =
  | {
      readonly type: "annotation";
      readonly id: string;
      readonly enabled: boolean;
      readonly theme: DesktopPreviewAnnotationTheme;
      readonly voice: DesktopPreviewAnnotationVoiceConfig;
    }
  | { readonly type: "annotationCancel"; readonly id: string }
  | { readonly type: "annotationEnabled"; readonly id: string; readonly enabled: boolean }
  | {
      readonly type: "annotationVoice";
      readonly id: string;
      readonly state: DesktopPreviewAnnotationVoiceState;
    };

export interface BetterT3PreviewStreamEvents {
  readonly onAnnotation?: (id: string, result: PreviewAnnotationSubmissionResult | null) => void;
  readonly onAnnotationVoice?: (id: string, event: DesktopPreviewAnnotationVoiceEvent) => void;
}

const isAnnotation = Schema.is(PreviewAnnotationSubmissionResultSchema);
const isVoiceEvent = Schema.is(DesktopPreviewAnnotationVoiceEventSchema);

/** Returns false for a message the caller still has to handle. */
export function betterT3StreamMessage(
  events: BetterT3PreviewStreamEvents,
  message: object,
): boolean {
  const { type, id } = message as Record<string, unknown>;
  if (type === "annotation" && typeof id === "string" && "result" in message) {
    events.onAnnotation?.(id, isAnnotation(message.result) ? message.result : null);
    return true;
  }
  if (
    type === "annotationVoice" &&
    typeof id === "string" &&
    "event" in message &&
    isVoiceEvent(message.event)
  ) {
    events.onAnnotationVoice?.(id, message.event);
    return true;
  }
  return false;
}
