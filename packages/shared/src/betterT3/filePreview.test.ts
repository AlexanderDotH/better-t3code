import { describe, expect, it } from "vite-plus/test";

import { fileThumbnailKind } from "../filePreview.ts";

describe("attachment preview classification", () => {
  it.each([
    [
      "Kick Off.DOCX",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "document",
    ],
    ["notes.docx", "application/octet-stream", "document"],
    ["source.ts", "", "text"],
    ["README.md", "", "text"],
    ["report.pdf", "", "pdf"],
    ["screenshot.png", "", "image"],
    ["clip.mp4", "", "video"],
    ["archive.zip", "application/zip", null],
    ["table.csv", "application/vnd.ms-excel", "text"],
    ["notes.doc", "application/msword", null],
    ["recording.wav", "", null],
  ])("chooses a thumbnail for %s only when it can be rendered", (name, mimeType, expected) => {
    expect(fileThumbnailKind({ name, mimeType })).toBe(expected);
  });
});
