import {
  inspectExtensionTar,
  MAX_ARCHIVE_BYTES,
  MAX_TAR_BYTES,
} from "@t3tools/shared/extensionArchive";

export async function previewExtensionArchive(file: File) {
  if (file.size > MAX_ARCHIVE_BYTES) return null;
  // Keep the reviewed bytes. A file on disk may change before the user clicks Install.
  const bytes = new Uint8Array(await file.arrayBuffer());
  const reader = new Blob([bytes])
    .stream()
    .pipeThrough(new DecompressionStream("gzip"))
    .getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > MAX_TAR_BYTES) throw new Error("Archive expands beyond the limit");
      chunks.push(chunk.value);
    }
  } finally {
    await reader.cancel();
  }
  const tar = new Uint8Array(await new Blob(chunks).arrayBuffer());
  const { item } = await inspectExtensionTar(tar, bytes, "local");
  return { pkg: item, bytes };
}
