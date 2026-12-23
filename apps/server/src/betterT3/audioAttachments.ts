// @effect-diagnostics nodeBuiltinImport:off -- attachment file names are built by synchronous helpers
import * as NodePath from "node:path";

export const SAFE_AUDIO_FILE_EXTENSIONS = [
  ".aac",
  ".flac",
  ".m4a",
  ".mp3",
  ".ogg",
  ".wav",
  ".webm",
] as const;
const AUDIO_EXTENSION_BY_MIME_TYPE: Readonly<Record<string, string>> = {
  "audio/aac": ".aac",
  "audio/flac": ".flac",
  "audio/mp4": ".m4a",
  "audio/mpeg": ".mp3",
  "audio/ogg": ".ogg",
  "audio/wav": ".wav",
  "audio/webm": ".webm",
  "audio/x-m4a": ".m4a",
};

export function audioFileExtension(attachment: {
  readonly name: string;
  readonly mimeType: string;
}): string {
  const fileExtension = NodePath.extname(attachment.name).toLowerCase();
  return SAFE_AUDIO_FILE_EXTENSIONS.includes(
    fileExtension as (typeof SAFE_AUDIO_FILE_EXTENSIONS)[number],
  )
    ? fileExtension
    : (AUDIO_EXTENSION_BY_MIME_TYPE[attachment.mimeType.toLowerCase()] ?? ".bin");
}
