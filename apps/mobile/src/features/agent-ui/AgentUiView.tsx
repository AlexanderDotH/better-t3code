import { Renderer, type ParseResult } from "@openuidev/react-lang";
import { createArchiveLists } from "@t3tools/shared/agentUiArchiveList";
import { useGT } from "gt-react-native";
import { useEffect, useState } from "react";
import { View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { tryOpenWebLink } from "../../lib/openExternalUrl";
import { agentUiActionTarget, agentUiContinueMessage } from "./agentUiLogic";
import {
  AgentUiActionHostContext,
  AgentUiArchiveListsContext,
  AgentUiDownloaderContext,
  AgentUiInertMarkdownContext,
  AgentUiMediaContext,
  AgentUiPressContext,
  AgentUiScrollContext,
  AgentUiUploaderContext,
  type AgentUiDownloader,
  type AgentUiMediaSource,
  type AgentUiScrollSource,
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
  readonly downloader?: AgentUiDownloader | undefined;
  /** Signs links to the app's archived files; without it Media only shows their names. */
  readonly media?: AgentUiMediaSource | undefined;
  /** Scrolling of the screen around the document, so its files load as they come into view. */
  readonly scroll?: AgentUiScrollSource | undefined;
  /** Runs before each button's action. */
  readonly onPress?: (() => void) | undefined;
  /** Markdown shows text only: no links, images or embeds. For answers about private data. */
  readonly inertMarkdown?: boolean | undefined;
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
  archive: unsavedTool,
  archive_do: unsavedTool,
};

const LOADER_DELAY_MS = 600;

/** Mounted while a query runs, and only visible once it takes a while. */
function SlowQueryLoader() {
  const [isSlow, setIsSlow] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the spinner appears after time passed, which no event reports
  useEffect(() => {
    const timer = setTimeout(() => setIsSlow(true), LOADER_DELAY_MS);
    return () => clearTimeout(timer);
  }, []);
  return isSlow ? (
    <View pointerEvents="none" className="absolute top-0 right-0 z-10">
      <AppActivityIndicator size="small" colorClassName="accent-foreground-muted" />
    </View>
  ) : null;
}

const openUrl = (url: string) => void tryOpenWebLink(url);

export function AgentUiView(props: AgentUiViewProps) {
  const gt = useGT();
  const { onContinue, tools = UNSAVED_TOOLS } = props;
  const [archiveLists] = useState(() =>
    createArchiveLists((query) => tools.archive?.(query) ?? unsavedTool()),
  );
  const continueDisabledReason =
    props.continueDisabledReason ?? (onContinue ? null : gt`Sending from here is not available.`);
  return (
    <AgentUiActionHostContext value={{ openUrl, continueDisabledReason }}>
      <AgentUiUploaderContext value={props.uploader ?? null}>
        <AgentUiDownloaderContext value={props.downloader ?? null}>
          <AgentUiMediaContext value={props.media ?? null}>
            <AgentUiScrollContext value={props.scroll ?? null}>
              <AgentUiPressContext value={props.onPress ?? null}>
                <AgentUiInertMarkdownContext value={props.inertMarkdown === true}>
                  <AgentUiArchiveListsContext value={archiveLists}>
                    <Renderer
                      response={props.document}
                      library={agentUiLibrary}
                      isStreaming={props.streaming}
                      {...(props.initialState ? { initialState: props.initialState } : {})}
                      {...(props.onStateUpdate ? { onStateUpdate: props.onStateUpdate } : {})}
                      {...(props.onParseResult ? { onParseResult: props.onParseResult } : {})}
                      toolProvider={tools}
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
                    >
                      <View>
                        {/* OpenUI dims everything on each query and hides it when one fails. */}
                        <Renderer.Content style={{ opacity: 1, display: "flex" }} />
                        <Renderer.QueryLoading>
                          <SlowQueryLoader />
                        </Renderer.QueryLoading>
                      </View>
                    </Renderer>
                  </AgentUiArchiveListsContext>
                </AgentUiInertMarkdownContext>
              </AgentUiPressContext>
            </AgentUiScrollContext>
          </AgentUiMediaContext>
        </AgentUiDownloaderContext>
      </AgentUiUploaderContext>
    </AgentUiActionHostContext>
  );
}
