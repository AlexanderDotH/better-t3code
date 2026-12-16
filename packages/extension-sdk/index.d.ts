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
}
export interface ExtensionResponse {
  title?: string;
  steps?: readonly { label: string; state: "done" | "pending" | "failed" | "skipped" | "active" }[];
  detail?: string;
  html?: string;
  context?: string;
  result?: unknown;
  confirmation?: string;
  fingerprint?: string;
  storage?: Partial<ExtensionRequest["storage"]>;
}
export type ExtensionHandler = (
  req: ExtensionRequest,
  progress: (line: string) => void,
) => ExtensionResponse | Promise<ExtensionResponse>;
export declare function defineExtension(handler: ExtensionHandler): ExtensionHandler;
