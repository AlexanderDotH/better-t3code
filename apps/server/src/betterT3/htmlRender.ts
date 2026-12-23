import { HTML_RENDER_BACKDROP_SCRIPT, HTML_RENDER_EMBED_PARAM } from "@t3tools/shared/htmlRender";

import type { OpenMediaFile } from "../assets/MediaFile.ts";

export const isEmbedded = (url: URL) => url.searchParams.has(HTML_RENDER_EMBED_PARAM);

/** Scripts the response appends to a saved HTML document. */
export const addedScripts = (
  asset: {
    readonly mimeType?: string;
    readonly file?: OpenMediaFile;
    readonly renderIntent?: "mcp-app" | "file-preview";
    readonly forwardHtmlEscape?: boolean;
    readonly embeddedHtml?: boolean;
  },
  escapeScript: string,
) =>
  (asset.embeddedHtml && asset.mimeType === "text/html" && !asset.file && !asset.renderIntent
    ? HTML_RENDER_BACKDROP_SCRIPT
    : "") + (asset.forwardHtmlEscape ? escapeScript : "");
