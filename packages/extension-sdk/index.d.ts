export declare const apiVersion: 1;
export interface ExtensionManifest {
  apiVersion: 1;
  title: string;
  entry: string;
  permissions: readonly string[];
  preview?: string;
  contributes: readonly (
    | "chat.header"
    | "chat.details"
    | "chat.composer"
    | "commands"
    | "views"
    | "events"
    | "context"
    | "tools"
    | "storage"
  )[];
  actions: readonly {
    id: string;
    title: string;
    kind: "read" | "check" | "write" | "local";
    agent?: boolean;
    shortcut?: string;
    description?: string;
    requiresInput?: boolean;
    /** JSON Schema describing the action's arguments. */
    input?: Record<string, unknown>;
  }[];
}
export interface ExtensionRequest {
  event:
    | "open"
    | "refresh"
    | "message"
    | "settled"
    | "branch"
    | "context"
    | "action"
    | "prepare"
    | "close";
  threadId: string;
  projectId: string;
  cwd: string;
  /** Private per-extension, per-project folder for persistent files. Never the checkout. */
  dataDir: string;
  branch: string;
  commit: string;
  issues: readonly { key: string; title: string; url: string }[];
  storage: {
    chat: Record<string, unknown>;
    project: Record<string, unknown>;
    global: Record<string, unknown>;
  };
  action?: string;
  args?: Record<string, unknown>;
  fingerprint?: string;
  /** Reply fields this host accepts beyond the original set. Older hosts omit the list and reject unknown fields. */
  capabilities?: readonly "busy"[];
}
export interface ExtensionResponse {
  title?: string;
  steps?: readonly { label: string; state: "done" | "pending" | "failed" | "skipped" | "active" }[];
  detail?: string;
  html?: string;
  /** Shows the chat as working until a later reply omits it. Send only if `capabilities` includes "busy". */
  busy?: boolean;
  context?: string;
  result?: unknown;
  confirmation?: string;
  fingerprint?: string;
  storage?: Partial<ExtensionRequest["storage"]>;
}
/** The chat shows no refresh while an action runs, so a long action reports its own status. */
export type ExtensionProgress = Pick<ExtensionResponse, "title" | "steps" | "detail" | "html">;
export type ExtensionHandler = (
  req: ExtensionRequest,
  /** A string adds a log line. An object replaces the fields it contains in the status. */
  progress: (update: string | ExtensionProgress) => void,
) => ExtensionResponse | Promise<ExtensionResponse>;
export declare function defineExtension(handler: ExtensionHandler): ExtensionHandler;
