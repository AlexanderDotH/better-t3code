import type { ProviderDriverKind } from "@t3tools/contracts";
import { ArrowUpIcon, ServerIcon } from "lucide-react";
import type { ReactNode, RefObject } from "react";

import { useInterfaceTranslator } from "~/hooks/useInterfaceTranslator";

import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import type { McpWorkspaceSummary } from "./mcpWorkspace.logic";

export interface McpWorkspaceCardProps {
  readonly providerDisplayName: string;
  readonly providerDriver: ProviderDriverKind | null;
  readonly providerAccentColor?: string;
  readonly summary: McpWorkspaceSummary;
  readonly expanded?: boolean;
  readonly expansionBlocked?: boolean;
  readonly expandButtonRef?: RefObject<HTMLButtonElement | null>;
  readonly workbench?: ReactNode;
  readonly onExpand: () => void;
}

export function McpWorkspaceCard({
  expandButtonRef,
  expanded,
  expansionBlocked,
  onExpand,
  providerAccentColor,
  providerDisplayName,
  providerDriver,
  summary,
  workbench,
}: McpWorkspaceCardProps) {
  const translate = useInterfaceTranslator().message;
  return (
    <article
      className="mcp-workspace-card"
      data-expanded={expanded ? "true" : undefined}
      data-mcp-workspace-card="true"
      data-mcp-workspace-state={summary.state}
      data-workspace-card-compact-surface="true"
      aria-label={
        expanded
          ? translate("settings.mcp.workspace.title")
          : translate("settings.mcp.workspace.overview")
      }
    >
      <header
        className="mcp-workspace-card__content"
        data-workspace-card-compact-content="true"
        hidden={expanded}
      >
        {providerDriver ? (
          <ProviderInstanceIcon
            accentColor={providerAccentColor}
            displayName={providerDisplayName}
            driverKind={providerDriver}
            className="size-5"
            iconClassName="size-4"
            showBadge
          />
        ) : (
          <ServerIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        )}
        <div className="mcp-workspace-card__summary">
          <div className="min-w-0">
            <strong className="block truncate font-medium text-sm">{providerDisplayName}</strong>
            <span className="mcp-workspace-card__freshness truncate text-muted-foreground text-2xs">
              {summary.freshnessLabel}
            </span>
          </div>
          <span
            className="truncate text-muted-foreground text-2xs"
            data-mcp-workspace-state={summary.state}
          >
            {summary.statusLabel}
          </span>
        </div>
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                ref={expandButtonRef}
                type="button"
                className="mcp-workspace-card__expand"
                aria-label={translate("settings.mcp.workspace.expand")}
                disabled={expansionBlocked}
                onClick={onExpand}
              />
            }
          >
            <ArrowUpIcon aria-hidden />
          </TooltipTrigger>
          <TooltipPopup side="top">{translate("settings.mcp.workspace.expand")}</TooltipPopup>
        </Tooltip>
      </header>
      {expanded ? workbench : null}
    </article>
  );
}
