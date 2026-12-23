import { type PickedElementStackFrame } from "@t3tools/contracts";
import { type PreviewAnnotationDocumentSource } from "@t3tools/contracts";
import { type PreviewAnnotationPayload } from "@t3tools/contracts";
import { redactPreviewDocumentAssetTokens } from "@t3tools/shared/composerContextReferences";
export function withPreviewAnnotationDocumentSource(
  annotation: PreviewAnnotationPayload,
  documentSource: PreviewAnnotationDocumentSource,
  assetUrl: string,
): PreviewAnnotationPayload {
  // The page can repeat its asset credential outside a URL, including in its title or style values.
  const assetToken = URL.parse(assetUrl)?.pathname.match(
    /\/api\/assets\/([\w-]+\.[\w-]{43})\//,
  )?.[1];
  const redact = (text: string) => {
    const redacted = redactPreviewDocumentAssetTokens(text);
    return assetToken === undefined ? redacted : redacted.replaceAll(assetToken, "[redacted]");
  };
  const nullable = (text: string | null) => (text === null ? null : redact(text));
  const redactFrame = (frame: PickedElementStackFrame): PickedElementStackFrame => ({
    ...frame,
    functionName: nullable(frame.functionName),
    fileName: nullable(frame.fileName),
  });
  return {
    ...annotation,
    documentSource,
    pageUrl: "",
    pageTitle:
      nullable(annotation.pageTitle)?.trim() ||
      (documentSource._tag === "workspace-file" ? documentSource.path : documentSource.fileName),
    comment: redact(annotation.comment),
    elements: annotation.elements.map((target) => {
      const { element } = target;
      return {
        ...target,
        element: {
          ...element,
          pageUrl: "",
          pageTitle: nullable(element.pageTitle),
          tagName: redact(element.tagName),
          selector: nullable(element.selector),
          htmlPreview: redact(element.htmlPreview),
          componentName: nullable(element.componentName),
          source: element.source === null ? null : redactFrame(element.source),
          stack: element.stack.map(redactFrame),
          styles: redact(element.styles),
        },
      };
    }),
    styleChanges: annotation.styleChanges.map((change) => ({
      ...change,
      selector: nullable(change.selector),
      property: redact(change.property),
      previousValue: redact(change.previousValue),
      value: redact(change.value),
    })),
  };
}
