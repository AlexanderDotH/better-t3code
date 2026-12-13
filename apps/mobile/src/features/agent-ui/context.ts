import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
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
