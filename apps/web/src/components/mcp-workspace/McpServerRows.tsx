import { CheckIcon, CopyIcon } from "lucide-react";
import { part, plural, useGT } from "gt-react";

import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";

import type { McpServerRow, McpServerRowState } from "./mcpWorkspace.logic";

export interface McpServerRowsProps {
  readonly providerDisplayName: string;
  readonly rows: readonly McpServerRow[];
  readonly onSignIn?: (() => void) | undefined;
}

function LoginCommand({ command }: { readonly command: string }) {
  const gt = useGT();
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  return (
    <button
      type="button"
      className="mcp-server-row__command"
      aria-label={gt`Copy command`}
      onClick={() => copyToClipboard(command)}
    >
      <code>{command}</code>
      {isCopied ? <CheckIcon aria-hidden /> : <CopyIcon aria-hidden />}
    </button>
  );
}

export function McpServerRows({ onSignIn, providerDisplayName, rows }: McpServerRowsProps) {
  const gt = useGT();
  const stateLabel: Record<McpServerRowState, string> = {
    connected: gt({ context: "MCP server state" })`Connected`,
    connecting: gt({ context: "MCP server state" })`Connecting`,
    "needs-login": gt({ context: "MCP server state" })`Needs login`,
    failed: gt({ context: "MCP server state" })`Failed`,
    disabled: gt({ context: "MCP server state" })`Disabled`,
    "not-started": gt({ context: "MCP server state" })`Not started`,
    unreported: gt({ context: "MCP server state" })`Configured`,
  };
  const sourceLabel = (row: McpServerRow) =>
    row.origin === "t3"
      ? "T3 Code"
      : row.origin === "provider-config"
        ? gt`${{ provider: providerDisplayName }} config`
        : providerDisplayName;
  return (
    <ul className="mcp-server-rows" data-mcp-server-rows="true">
      {rows.map((row) => (
        <li
          key={row.key}
          className="mcp-server-row"
          data-mcp-server-row={row.name}
          data-state={row.state}
        >
          <span aria-hidden className="mcp-server-row__dot" data-state={row.state} />
          <span className="mcp-server-row__name">{row.name}</span>
          <span className="mcp-server-row__source">{sourceLabel(row)}</span>
          <span className="mcp-server-row__state">
            {stateLabel[row.state]}
            {row.toolCount === undefined ? null : (
              <span className="mcp-server-row__tools">
                {gt`${plural(
                  { count: row.toolCount },
                  {
                    one: part`${{ count: row.toolCount }} tool`,
                    other: part`${{ count: row.toolCount }} tools`,
                  },
                )}`}
              </span>
            )}
          </span>
          {row.loginCommand ? (
            <LoginCommand command={row.loginCommand} />
          ) : row.canAuthorize && onSignIn ? (
            <button type="button" className="mcp-server-row__action" onClick={onSignIn}>
              {gt`Sign in`}
            </button>
          ) : null}
          {row.reason && (row.state === "failed" || !row.loginCommand) ? (
            <span className="mcp-server-row__reason">{row.reason}</span>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
