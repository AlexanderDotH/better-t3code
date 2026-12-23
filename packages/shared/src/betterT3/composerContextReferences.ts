import type { PreviewAnnotationContextRecord } from "@t3tools/contracts";

const assetPathSlash = String.raw`(?:/|%2f|\\/)`;
const previewDocumentAssetToken = new RegExp(
  `(${assetPathSlash}api${assetPathSlash}assets${assetPathSlash})` +
    String.raw`[\w-]+(?:\.|%2e|\\\.)[\w-]{43}(?![\w-])`,
  "gi",
);

export function redactPreviewDocumentAssetTokens(text: string): string {
  return text.replace(previewDocumentAssetToken, "$1[redacted]");
}

type AnnotationSource = Pick<
  PreviewAnnotationContextRecord,
  "documentSource" | "pageTitle" | "pageUrl"
>;

/** The first lines of an annotation: the page, or the document a preview showed. */
export function betterT3AnnotationSourceLines(record: AnnotationSource): string[] {
  const { documentSource } = record;
  const lines: string[] = [];
  const page = record.pageTitle?.trim() || (documentSource === undefined ? record.pageUrl : "");
  if (page) lines.push(`page: ${page}`);
  if (documentSource?._tag === "workspace-file") {
    lines.push(`workspace file: ${documentSource.path}`);
  } else if (documentSource?._tag === "attachment") {
    lines.push(
      `file attachment: ${documentSource.fileName}`,
      `attachmentId: ${documentSource.attachmentId}`,
    );
  } else {
    lines.push(`url: ${record.pageUrl}`);
  }
  return lines;
}

/** Elements of a document have no URL worth sending: it only points at the preview. */
export const betterT3AnnotationElement = <Element extends { readonly pageUrl: string }>(
  { documentSource }: AnnotationSource,
  element: Element,
): Element => (documentSource === undefined ? element : { ...element, pageUrl: "" });

export const betterT3AnnotationPayload = ({ documentSource }: AnnotationSource, payload: string) =>
  documentSource === undefined ? payload : redactPreviewDocumentAssetTokens(payload);
