import { Renderer, type ActionEvent, type ParseResult } from "@openuidev/react-lang";
import {
  AGENT_UI_IDLE_AGENT_STATUS,
  AGENT_UI_OPEN_THREAD_ACTION,
  agentUiAgentStatusThreadId,
  agentUiArchiveQuery,
} from "@t3tools/shared/agentUiTools";
import { createArchiveLists } from "@t3tools/shared/agentUiArchiveList";
import { msg, useGT } from "gt-react";
import { useEffect, useState } from "react";

import { m } from "../../betterT3/messages";
import { Spinner } from "../ui/spinner";
import {
  AgentUiArchiveListsContext,
  AgentUiDownloaderContext,
  AgentUiFileReaderContext,
  type AgentUiFileReader,
  AgentUiInertMarkdownContext,
  AgentUiMediaContext,
  AgentUiPressContext,
  AgentUiUploaderContext,
  type AgentUiDownloader,
  type AgentUiMediaSource,
  type AgentUiTools,
  type AgentUiUploader,
} from "./context";
import { AgentUiActionHostContext, agentUiLibrary } from "./library";

export interface AgentUiViewProps {
  /** OpenUI Lang program; may be partial while `streaming`. */
  readonly document: string;
  readonly streaming: boolean;
  readonly allowStreetTiles?: boolean | undefined;
  readonly initialState?: Record<string, unknown> | undefined;
  readonly onStateUpdate?: ((state: Record<string, unknown>) => void) | undefined;
  /** Defaults to tools that reject, so a Query shows its default value. */
  readonly tools?: AgentUiTools | undefined;
  readonly uploader?: AgentUiUploader | undefined;
  readonly readFile?: AgentUiFileReader | undefined;
  readonly downloader?: AgentUiDownloader | undefined;
  /** Signs links to the app's archived files; without it Media only shows their names. */
  readonly media?: AgentUiMediaSource | undefined;
  /** Runs before each button's action. */
  readonly onPress?: (() => void) | undefined;
  /** Markdown shows text only: no links, images or embeds. For answers about private data. */
  readonly inertMarkdown?: boolean | undefined;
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
  archive: async (args) =>
    agentUiArchiveQuery(args) === "idle"
      ? null
      : { view: "error", message: m(msg("Save and open this app to access its archive.")) },
  archive_do: unsavedTool,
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

const LOADER_DELAY_MS = 600;

/** Mounted while a query runs, and only visible once it takes a while. */
function SlowQueryLoader() {
  const [isSlow, setIsSlow] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the spinner appears after time passed, which no event reports
  useEffect(() => {
    const timer = window.setTimeout(() => setIsSlow(true), LOADER_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, []);
  return isSlow ? <Spinner tone="muted" size="md" className="absolute end-0 top-0 z-1" /> : null;
}

export function AgentUiView({
  document,
  streaming,
  allowStreetTiles = false,
  initialState,
  onStateUpdate,
  tools,
  uploader,
  downloader,
  readFile,
  media,
  onPress,
  inertMarkdown = false,
  onContinue,
  continueDisabledReason,
  onOpenUrl,
  onOpenThread,
  onParseResult,
}: AgentUiViewProps) {
  const gt = useGT();
  const [archiveLists] = useState(() =>
    createArchiveLists((query) => (tools ?? UNSAVED_TOOLS).archive?.(query) ?? unsavedTool()),
  );
  const actionHost = {
    allowStreetTiles,
    openUrl: (url: string) => {
      if (isWebUrl(url)) onOpenUrl?.(url);
    },
    continueDisabledReason:
      continueDisabledReason ?? (onContinue ? null : gt`Sending from this view is not available.`),
  };
  return (
    <AgentUiFileReaderContext value={readFile ?? null}>
      <AgentUiActionHostContext value={actionHost}>
        <AgentUiUploaderContext value={uploader ?? null}>
          <AgentUiDownloaderContext value={downloader ?? null}>
            <AgentUiMediaContext value={media ?? null}>
              <AgentUiPressContext value={onPress ?? null}>
                <AgentUiInertMarkdownContext value={inertMarkdown}>
                  <AgentUiArchiveListsContext value={archiveLists}>
                    {/* OpenUI dims everything on each query; a document that polls would flicker. */}
                    <div className="min-w-0 [&>[aria-busy]>div:last-child]:opacity-100!">
                      <Renderer
                        response={document}
                        library={agentUiLibrary}
                        isStreaming={streaming}
                        {...(initialState ? { initialState } : {})}
                        {...(onStateUpdate ? { onStateUpdate } : {})}
                        {...(onParseResult ? { onParseResult } : {})}
                        toolProvider={tools ?? UNSAVED_TOOLS}
                        publishObservability={false}
                        queryLoader={<SlowQueryLoader />}
                        onAction={(event) => {
                          if (event.type === "continue_conversation") {
                            const message = agentUiContinueMessage(event);
                            if (message && actionHost.continueDisabledReason === null) {
                              onContinue?.(message);
                            }
                          } else if (event.type === "open_url") {
                            actionHost.openUrl(String(event.params.url));
                          } else if (event.type === AGENT_UI_OPEN_THREAD_ACTION) {
                            const threadId = event.params.threadId;
                            if (typeof threadId === "string" && threadId.trim() !== "") {
                              onOpenThread?.(threadId.trim());
                            }
                          }
                        }}
                      />
                    </div>
                  </AgentUiArchiveListsContext>
                </AgentUiInertMarkdownContext>
              </AgentUiPressContext>
            </AgentUiMediaContext>
          </AgentUiDownloaderContext>
        </AgentUiUploaderContext>
      </AgentUiActionHostContext>
    </AgentUiFileReaderContext>
  );
}
