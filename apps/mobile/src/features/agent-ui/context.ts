import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { type ArchiveLists, createArchiveLists } from "@t3tools/shared/agentUiArchiveList";
import type { ArchiveMediaLink, ArchiveMediaVariant } from "@t3tools/shared/agentUiTools";
import { createContext } from "react";

/** Tools a Query or Mutation in a document can call, keyed by tool name. */
export type AgentUiTools = Readonly<
  Record<string, (args: Record<string, unknown>) => Promise<unknown>>
>;

/** Lets the user pick a file for a FileUpload; resolves with its name, or null when cancelled. */
export type AgentUiUploader = (options: {
  readonly onProgress: (fraction: number) => void;
  readonly signal: AbortSignal;
}) => Promise<string | null>;
export const AgentUiUploaderContext = createContext<AgentUiUploader | null>(null);

/** Saves one of the app's files on the user's device, and shows why when it cannot. */
export type AgentUiDownloader = (name: string) => Promise<void>;
export const AgentUiDownloaderContext = createContext<AgentUiDownloader | null>(null);

/** Signs a link to an archived file; `renew` replaces one that stopped working. */
export type AgentUiMediaSource = (
  mediaId: string,
  variant: ArchiveMediaVariant,
  renew?: boolean,
) => Promise<ArchiveMediaLink>;
export const AgentUiMediaContext = createContext<AgentUiMediaSource | null>(null);

/** Calls back while the screen around a document scrolls; null where every mounted file is near. */
export type AgentUiScrollSource = (listener: () => void) => () => void;
export const AgentUiScrollContext = createContext<AgentUiScrollSource | null>(null);

/** Opens the list an archive answer belongs to; the app's document then needs no paging. */
export const AgentUiArchiveListsContext = createContext<ArchiveLists>(
  createArchiveLists(() => Promise.resolve(null)),
);

/** Runs before a button's action, so the queries it refreshes ask the server. */
export const AgentUiPressContext = createContext<(() => void) | null>(null);

/** True where Markdown may hold an answer about private data, which must not load or link anything. */
export const AgentUiInertMarkdownContext = createContext(false);

/** How the thread sends a `@ToAssistant` message; `disabledReason` explains why it cannot. */
export interface AgentUiChatHost {
  readonly send: ((text: string) => Promise<unknown>) | undefined;
  readonly disabledReason: string | null;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}
export const AgentUiChatHostContext = createContext<AgentUiChatHost | null>(null);

/** The assistant message a block belongs to. */
export interface AgentUiMessage {
  readonly messageId: string;
  readonly streaming: boolean;
}
export const AgentUiMessageContext = createContext<AgentUiMessage | null>(null);

/** Set by AgentUiView: how links open and why `@ToAssistant` cannot send right now. */
export interface AgentUiActionHost {
  readonly openUrl: (url: string) => void;
  readonly continueDisabledReason: string | null;
}
export const AgentUiActionHostContext = createContext<AgentUiActionHost>({
  openUrl: () => undefined,
  continueDisabledReason: null,
});

/** The block whose elements animate in as they first appear; absent where nothing animates. */
export interface AgentUiBuildUpScope {
  readonly blockKey: string;
  readonly live: boolean;
}
export const AgentUiBuildUpContext = createContext<AgentUiBuildUpScope | null>(null);
