import { Renderer, type ParseResult } from "@openuidev/react-lang";
import { useGT } from "gt-react-native";

import { tryOpenWebLink } from "../../lib/openExternalUrl";
import { agentUiActionTarget, agentUiContinueMessage } from "./agentUiLogic";
import {
  AgentUiActionHostContext,
  AgentUiUploaderContext,
  type AgentUiTools,
  type AgentUiUploader,
} from "./context";
import { agentUiLibrary } from "./library";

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
  /** Opens a thread `@OpenThread` names; without it the action does nothing. */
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
  agent_status: unsavedTool,
};

const openUrl = (url: string) => void tryOpenWebLink(url);

export function AgentUiView(props: AgentUiViewProps) {
  const gt = useGT();
  const { onContinue } = props;
  const continueDisabledReason =
    props.continueDisabledReason ?? (onContinue ? null : gt`Sending from here is not available.`);
  return (
    <AgentUiActionHostContext value={{ openUrl, continueDisabledReason }}>
      <AgentUiUploaderContext value={props.uploader ?? null}>
        <Renderer
          response={props.document}
          library={agentUiLibrary}
          isStreaming={props.streaming}
          {...(props.initialState ? { initialState: props.initialState } : {})}
          {...(props.onStateUpdate ? { onStateUpdate: props.onStateUpdate } : {})}
          {...(props.onParseResult ? { onParseResult: props.onParseResult } : {})}
          toolProvider={props.tools ?? UNSAVED_TOOLS}
          publishObservability={false}
          onAction={(event) => {
            const target = agentUiActionTarget(event);
            if (target?.kind === "open") openUrl(target.url);
            else if (target?.kind === "thread") props.onOpenThread?.(target.threadId);
            else if (target?.kind === "continue" && continueDisabledReason === null) {
              const message = agentUiContinueMessage(event);
              if (message) onContinue?.(message);
            }
          }}
        />
      </AgentUiUploaderContext>
    </AgentUiActionHostContext>
  );
}
