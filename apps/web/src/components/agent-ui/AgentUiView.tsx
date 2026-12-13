import { Renderer, type ActionEvent, type ParseResult } from "@openuidev/react-lang";
import {
  AGENT_UI_IDLE_AGENT_STATUS,
  AGENT_UI_OPEN_THREAD_ACTION,
  agentUiAgentStatusThreadId,
} from "@t3tools/shared/agentUiTools";
import { useGT } from "gt-react";

import { AgentUiUploaderContext, type AgentUiTools, type AgentUiUploader } from "./context";
import { AgentUiActionHostContext, agentUiLibrary } from "./library";

export interface AgentUiViewProps {
  /** OpenUI Lang program; may be partial while `streaming`. */
  readonly document: string;
  readonly streaming: boolean;
  readonly initialState?: Record<string, unknown> | undefined;
  readonly onStateUpdate?: ((state: Record<string, unknown>) => void) | undefined;
  /** Defaults to tools that reject, so a Query shows its default value. */
  readonly tools?: AgentUiTools | undefined;
  readonly uploader?: AgentUiUploader | undefined;
  /** Sends a `@ToAssistant` message; without it those buttons are disabled. */
  readonly onContinue?: ((message: string) => void) | undefined;
  readonly continueDisabledReason?: string | null | undefined;
  /** Opens an `@OpenUrl` or Link target; only http and https URLs reach it. */
  readonly onOpenUrl?: ((url: string) => void) | undefined;
  /** Opens the thread of `@OpenThread(threadId)`; without it that action does nothing. */
  readonly onOpenThread?: ((threadId: string) => void) | undefined;
  readonly onParseResult?: ((result: ParseResult | null) => void) | undefined;
}

const unsavedTool = () => Promise.reject(new Error("Save this app to connect it."));
const UNSAVED_TOOLS: AgentUiTools = {
  http: unsavedTool,
  files: unsavedTool,
  file_text: unsavedTool,
  records: unsavedTool,
  record_save: unsavedTool,
  record_delete: unsavedTool,
  agent_start: unsavedTool,
  // An empty thread id is idle without a server, so a refreshing status Query stays quiet in chat.
  agent_status: (args) =>
    agentUiAgentStatusThreadId(args) === null
      ? Promise.resolve(AGENT_UI_IDLE_AGENT_STATUS)
      : unsavedTool(),
};

function isWebUrl(value: unknown): value is string {
  return typeof value === "string" && /^https?:\/\//i.test(value);
}

function formValues(event: ActionEvent): Record<string, unknown> | null {
  const form = event.formName ? event.formState?.[event.formName] : undefined;
  if (!form || typeof form !== "object") return null;
  const values = Object.fromEntries(
    Object.entries(form).map(([name, field]) => [
      name,
      field && typeof field === "object" && "value" in field ? field.value : field,
    ]),
  );
  return Object.keys(values).length > 0 ? values : null;
}

/** The message `@ToAssistant` sends: its text, then any context and form values as JSON. */
function agentUiContinueMessage(event: ActionEvent): string {
  const parts = [event.humanFriendlyMessage.trim()];
  const context = event.params.context;
  if (context !== undefined && context !== null && context !== "") {
    parts.push(typeof context === "string" ? context : JSON.stringify(context));
  }
  const values = formValues(event);
  if (values) parts.push(JSON.stringify(values));
  return parts.filter((part) => part.length > 0).join("\n\n");
}

export function AgentUiView({
  document,
  streaming,
  initialState,
  onStateUpdate,
  tools,
  uploader,
  onContinue,
  continueDisabledReason,
  onOpenUrl,
  onOpenThread,
  onParseResult,
}: AgentUiViewProps) {
  const gt = useGT();
  const actionHost = {
    openUrl: (url: string) => {
      if (isWebUrl(url)) onOpenUrl?.(url);
    },
    continueDisabledReason:
      continueDisabledReason ?? (onContinue ? null : gt`Sending from this view is not available.`),
  };
  return (
    <AgentUiActionHostContext value={actionHost}>
      <AgentUiUploaderContext value={uploader ?? null}>
        <Renderer
          response={document}
          library={agentUiLibrary}
          isStreaming={streaming}
          {...(initialState ? { initialState } : {})}
          {...(onStateUpdate ? { onStateUpdate } : {})}
          {...(onParseResult ? { onParseResult } : {})}
          toolProvider={tools ?? UNSAVED_TOOLS}
          publishObservability={false}
          onAction={(event) => {
            if (event.type === "continue_conversation") {
              const message = agentUiContinueMessage(event);
              if (message && actionHost.continueDisabledReason === null) onContinue?.(message);
            } else if (event.type === "open_url") actionHost.openUrl(String(event.params.url));
            else if (event.type === AGENT_UI_OPEN_THREAD_ACTION) {
              const threadId = event.params.threadId;
              if (typeof threadId === "string" && threadId.trim() !== "") {
                onOpenThread?.(threadId.trim());
              }
            }
          }}
        />
      </AgentUiUploaderContext>
    </AgentUiActionHostContext>
  );
}
