import { resolveT3McpToolDefinition } from "@t3tools/shared/t3McpToolPresentation";

import type { WorkLogPresentationEntry } from "../work-log/presentation.ts";

export const betterT3IsMcpToolCall =
  (workEntryToolName: (entry: WorkLogPresentationEntry) => string | undefined) =>
  /** Other servers' tools carry an `mcp:` source; T3's own tools carry none and match by name. */
  (entry: WorkLogPresentationEntry): boolean =>
    entry.toolSource?.key.startsWith("mcp:") === true ||
    resolveT3McpToolDefinition(workEntryToolName(entry)) !== null;

// A file the server stored for a message's attachment. The message already shows it, so an
// agent reading it to see the image would only repeat it under the tool group.
const STORED_CHAT_ATTACHMENT_PATH =
  /(?:^|[\\/])attachments[\\/][a-z0-9_]+(?:-[a-z0-9_]+)*-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:-[a-z0-9]{1,10})?\.[a-z0-9]{1,10}$/i;

export const isBetterT3StoredAttachment = (path: string) => STORED_CHAT_ATTACHMENT_PATH.test(path);
