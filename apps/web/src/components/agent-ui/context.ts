import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import type { AgentAppBlock } from "@t3tools/shared/agentUi";
import { type ArchiveLists, createArchiveLists } from "@t3tools/shared/agentUiArchiveList";
import type { ArchiveMediaLink, ArchiveMediaVariant } from "@t3tools/shared/agentUiTools";
import { createContext, type ComponentType } from "react";

/** Tools a Query or Mutation in a document can call, keyed by tool name. */
export type AgentUiTools = Readonly<
  Record<string, (args: Record<string, unknown>) => Promise<unknown>>
>;

/** Where a drop zone shows the progress of its upload; without it the host shows a toast. */
export interface AgentUiUploadProgress {
  readonly signal: AbortSignal;
  readonly onProgress: (percent: number) => void;
}
/** Stores a file the user picked in a FileUpload component. Rejects with a text for the user. */
export type AgentUiUploader = (file: File, progress?: AgentUiUploadProgress) => Promise<void>;
export const AgentUiUploaderContext = createContext<AgentUiUploader | null>(null);

/** Saves one of the app's files on the user's device, and shows why when it cannot. */
export type AgentUiDownloader = (name: string) => Promise<void>;
export type AgentUiFileReader = (
  name: string,
  signal: AbortSignal,
  maxBytes: number,
) => Promise<Blob>;
export const AgentUiFileReaderContext = createContext<AgentUiFileReader | null>(null);
export const AgentUiDownloaderContext = createContext<AgentUiDownloader | null>(null);

/** Signs a link to an archived file; `renew` replaces one that stopped working. */
export type AgentUiMediaSource = (
  mediaId: string,
  variant: ArchiveMediaVariant,
  renew?: boolean,
) => Promise<ArchiveMediaLink>;
export const AgentUiMediaContext = createContext<AgentUiMediaSource | null>(null);

/** Opens the list an archive answer belongs to; the app's document then needs no paging. */
export const AgentUiArchiveListsContext = createContext<ArchiveLists>(
  createArchiveLists(() => Promise.resolve(null)),
);

/** Runs before a button's action, so the queries it refreshes ask the server. */
export const AgentUiPressContext = createContext<(() => void) | null>(null);

/** True where Markdown may hold an answer about private data, which must not load or link anything. */
export const AgentUiInertMarkdownContext = createContext(false);

/** How the chat sends a `@ToAssistant` message; `disabledReason` explains why it cannot. */
export interface AgentUiChatHost {
  readonly send: ((text: string) => Promise<void>) | undefined;
  readonly disabledReason: string | null;
  /** Where the thread lives, so a block saved as an app goes to the same environment. */
  readonly environmentId?: EnvironmentId;
  readonly threadId?: ThreadId;
}
export const AgentUiChatHostContext = createContext<AgentUiChatHost | null>(null);

export interface AgentAppSaveSlotProps {
  readonly block: AgentAppBlock;
  readonly messageId: string | null;
  /** `footer` renders under the block; `toolbar` beside its buttons, for example "Open app". */
  readonly placement: "footer" | "toolbar";
}
/** Renders under an `openui-app` block in chat, for example a bar that saves the app. */
export const AgentAppSaveSlotContext = createContext<ComponentType<AgentAppSaveSlotProps> | null>(
  null,
);

/** True inside the user's own messages, where an `openui-app` block is the app they attached. */
export const AgentAppAttachedContext = createContext(false);

const MAX_REMEMBERED_STATES = 200;
const rememberedStates = new Map<string, Record<string, unknown>>();

/** Form and `$state` values of chat blocks, so they survive the row remounting. Memory only. */
export const agentUiStateStore = {
  read: (key: string) => rememberedStates.get(key),
  write: (key: string, state: Record<string, unknown>) => {
    rememberedStates.delete(key);
    rememberedStates.set(key, state);
    if (rememberedStates.size > MAX_REMEMBERED_STATES) {
      const oldest = rememberedStates.keys().next().value;
      if (oldest !== undefined) rememberedStates.delete(oldest);
    }
  },
};
