/* oxlint-disable unicorn/require-post-message-target-origin -- dedicated worker messages only reach their owner */
import { readTimeline } from "./timeline";

self.onmessage = async (event: MessageEvent<Blob>) => {
  try {
    self.postMessage(readTimeline(JSON.parse(await event.data.text())));
  } catch {
    self.postMessage(null);
  }
};
