import type { FilePreviewKind } from "../filePreview.ts";

type PreviewFile = { readonly name: string; readonly mimeType?: string };

/** Lightweight previews shown inside a chat, separate from the full file viewer. */
export const betterT3FileThumbnailKind =
  (filePreviewKind: (file: PreviewFile) => FilePreviewKind) => (file: PreviewFile) => {
    const mime = file.mimeType?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
    if (
      mime === "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
      ((!mime || mime === "application/octet-stream" || mime === "application/zip") &&
        /\.docx$/i.test(file.name))
    ) {
      return "document" as const;
    }
    const kind = filePreviewKind(file);
    if (kind === "html" || kind === "markdown") return "text" as const;
    return kind === "unsupported" || kind === "audio" || kind === "archive" || kind === "sqlite"
      ? null
      : kind;
  };

export const FILE_THUMBNAIL_TEXT_MAX_BYTES = 16 * 1024;
