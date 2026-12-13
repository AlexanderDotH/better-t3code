import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import type { AgentAppBlock } from "@t3tools/shared/agentUi";
import { createContext, type ComponentType } from "react";

/** Tools a Query or Mutation in a document can call, keyed by tool name. */
export type AgentUiTools = Readonly<
  Record<string, (args: Record<string, unknown>) => Promise<unknown>>
>;

/** Receives a file the user picked in a FileUpload component. */
export type AgentUiUploader = (file: File) => Promise<void>;
export const AgentUiUploaderContext = createContext<AgentUiUploader | null>(null);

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
