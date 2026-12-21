import type { ToolsBoardTarget } from "@t3tools/client-runtime/tools-board";
import {
  McpEnvironmentVariableName,
  McpHeaderName,
  McpServerName,
  type McpServerConfig,
  type McpServerOAuth,
  type McpServerVariable,
} from "@t3tools/contracts";
import { isInterfaceMessageKey } from "@t3tools/shared/interfaceLanguage";
import * as Schema from "effect/Schema";

const isServerName = Schema.is(McpServerName);
const isEnvironmentVariableName = Schema.is(McpEnvironmentVariableName);
const isHeaderName = Schema.is(McpHeaderName);

export interface McpSecretDraft {
  readonly rowId: string;
  readonly name: string;
  readonly value: string;
  readonly sensitive: boolean;
  readonly valueRedacted: boolean;
  readonly storedName?: string;
}

export interface McpServerDraft {
  readonly name: string;
  readonly enabled: boolean;
  readonly target: ToolsBoardTarget;
  readonly transport: "stdio" | "http";
  readonly command: string;
  readonly args: readonly { readonly rowId: string; readonly value: string }[];
  readonly env: readonly McpSecretDraft[];
  readonly url: string;
  readonly headers: readonly McpSecretDraft[];
  readonly oauth?: McpServerOAuth;
}

export class ManagementFormError extends Schema.TaggedError<ManagementFormError>()(
  "ManagementFormError",
  { messageKey: Schema.String.pipe(Schema.refine(isInterfaceMessageKey)) },
) {
  override get message(): string {
    return this.messageKey;
  }
}

function secretDrafts(values: readonly McpServerVariable[]): readonly McpSecretDraft[] {
  return values.map((entry, index) => ({
    rowId: String(index),
    name: entry.name,
    value: entry.valueRedacted ? "" : entry.value,
    sensitive: entry.sensitive,
    valueRedacted: entry.valueRedacted === true,
    storedName: entry.name,
  }));
}

export function mcpDraftFromServer(
  name: string,
  config?: McpServerConfig,
  target: ToolsBoardTarget = "all",
): McpServerDraft {
  const transport = config?.transport;
  return {
    name,
    enabled: config?.enabled ?? true,
    target,
    transport: transport?.type ?? "stdio",
    command: transport?.type === "stdio" ? transport.command : "",
    args:
      transport?.type === "stdio"
        ? transport.args.map((value, index) => ({ rowId: String(index), value }))
        : [],
    env: transport?.type === "stdio" ? secretDrafts(transport.env) : [],
    url: transport?.type === "http" ? transport.url : "",
    headers: transport?.type === "http" ? secretDrafts(transport.headers) : [],
    ...(transport?.type === "http" && transport.oauth ? { oauth: transport.oauth } : {}),
  };
}

function variables(
  entries: readonly McpSecretDraft[],
  kind: "env" | "headers",
  server: string,
): McpServerVariable[] {
  const names = new Set<string>();
  return entries
    .filter((entry) => entry.name.trim() || entry.value || entry.valueRedacted)
    .map((entry) => {
      const name = entry.name.trim();
      if (!(kind === "env" ? isEnvironmentVariableName : isHeaderName)(name)) {
        throw new ManagementFormError({ messageKey: "mobile.mcp.secretNameInvalid" });
      }
      const comparableName = kind === "headers" ? name.toLowerCase() : name;
      if (names.has(comparableName)) {
        throw new ManagementFormError({ messageKey: "mobile.mcp.secretNameDuplicate" });
      }
      names.add(comparableName);
      if (entry.valueRedacted && !entry.sensitive) {
        throw new ManagementFormError({ messageKey: "mobile.mcp.secretReenter" });
      }
      return {
        name,
        value: entry.value,
        sensitive: entry.sensitive,
        ...(entry.valueRedacted ? { valueRedacted: true } : {}),
        ...(entry.valueRedacted && entry.storedName && name !== entry.storedName
          ? { storedAs: { server, variable: entry.storedName } }
          : {}),
      };
    });
}

export function mcpServerFromDraft(
  draft: McpServerDraft,
  existingNames: readonly string[],
  originalName?: string,
): McpServerConfig {
  const name = draft.name.trim();
  if (!name) throw new ManagementFormError({ messageKey: "mobile.mcp.nameRequired" });
  if (!isServerName(name))
    throw new ManagementFormError({ messageKey: "mobile.mcp.invalidConfig" });
  if (existingNames.includes(name) && name !== originalName) {
    throw new ManagementFormError({ messageKey: "mobile.mcp.identifierDuplicate" });
  }
  if (draft.target !== "all" && !draft.target.length) {
    throw new ManagementFormError({ messageKey: "mobile.mcp.providerRequired" });
  }
  if (draft.transport === "stdio") {
    if (!draft.command.trim())
      throw new ManagementFormError({ messageKey: "mobile.mcp.commandRequired" });
    return {
      enabled: draft.enabled,
      transport: {
        type: "stdio",
        command: draft.command.trim(),
        args: draft.args.map((argument) => argument.value),
        env: variables(draft.env, "env", name),
      },
    };
  }
  const url = draft.url.trim();
  if (!/^(?:https?:\/\/.+|\$\{[^}]+\})/i.test(url)) {
    throw new ManagementFormError({ messageKey: "mobile.mcp.urlInvalid" });
  }
  return {
    enabled: draft.enabled,
    transport: {
      type: "http",
      url,
      headers: variables(draft.headers, "headers", name),
      ...(draft.oauth ? { oauth: draft.oauth } : {}),
    },
  };
}
