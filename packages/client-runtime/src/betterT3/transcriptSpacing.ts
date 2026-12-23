import { resolveTranscriptCommit } from "../voice-input/controller.ts";

/** The spaces a transcript needs to join the words on either side of where it lands. */
export function transcriptSpacing(
  text: string,
  position: number,
  transcript: string,
  locale: string,
): { readonly before: "" | " "; readonly after: "" | " " } {
  const draft = { ownerKey: "", text, selection: { start: position, end: position } };
  const result = resolveTranscriptCommit(draft, draft, transcript, locale);
  if (result.kind !== "commit") return { before: "", after: "" };
  const inserted = result.text.slice(position, position + result.text.length - text.length);
  return {
    before: inserted.startsWith(" ") ? " " : "",
    after: inserted.endsWith(" ") ? " " : "",
  };
}
