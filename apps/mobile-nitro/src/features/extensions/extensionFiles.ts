import { T3UIKit } from "app-t3uikit";
import * as Base64 from "effect/encoding/Base64";
import { msg } from "gt-i18n";
import { m } from "../../i18n/messages.ts";
import { t3Platform } from "../../platform/native.ts";

// The archive is sent inline as up to 10 MiB of base64.
const MAX_ARCHIVE_BYTES = ((10 * 1024 * 1024) / 4) * 3;

export async function pickExtensionArchive() {
  const picked = await new T3UIKit().pickDocuments({
    selectionLimit: 1,
    includeVideos: false,
    maxImageBytes: MAX_ARCHIVE_BYTES,
    maxImageEdge: 1024,
    imageMimeTypes: [],
  });
  const file = picked.attachments[0];
  try {
    if (picked.failedNames.length > 0)
      throw new Error(m(msg("Could not read the selected archive.")));
    if (!file) return null;
    if (
      picked.attachments.length !== 1 ||
      !file.name.toLowerCase().endsWith(".tgz") ||
      file.sizeBytes > MAX_ARCHIVE_BYTES
    ) {
      throw new Error(m(msg("Choose one .tgz archive up to 7.5 MiB.")));
    }
    const bytes = await t3Platform().readCacheFileBytes(file.path);
    return { name: file.name, archive: Base64.encode(new Uint8Array(bytes)) };
  } finally {
    for (const asset of picked.attachments) {
      for (const path of [asset.path, asset.thumbnailPath]) {
        if (path)
          void t3Platform()
            .removeCacheFiles(path)
            .catch(() => undefined);
      }
    }
  }
}
