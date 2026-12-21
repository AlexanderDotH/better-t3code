import { RegistryContext, useAtomValue } from "@effect/atom-react";
import type { AgentAppSummary, EnvironmentId } from "@t3tools/contracts";
import { useLocation, useNavigate } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { AppWindowIcon } from "lucide-react";
import { useContext, useState, type MouseEvent } from "react";

import { contextMenuSourceOf } from "../../contextMenuSource";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useAtomCommand } from "../../state/use-atom-command";
import { readLocalApi } from "../../localApi";
import { agentAppsAtom, agentAppsEnvironment } from "../../state/agentApps";
import { useEnvironments } from "../../state/environments";
import { AgentAppDeleteDialog } from "../agent-apps/AgentAppManageDialog";
import { groupAgentAppsByEnvironment } from "../agent-apps/agentApps.logic";
import { CollapsibleSectionHeader } from "../ui/collapsible-section-header";
import { SidebarGroup, SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "../ui/sidebar";

const APPS_EXPANDED_KEY = "t3code:sidebar:apps-expanded";

interface AppTarget {
  readonly environmentId: EnvironmentId;
  readonly app: AgentAppSummary;
}

/** Pinned agent apps, above the threads in both sidebar styles; hidden while there are none. */
export function SidebarAppsSection() {
  const gt = useGT();
  const navigate = useNavigate();
  const pathname = useLocation({ select: (location) => location.pathname });
  const apps = useAtomValue(agentAppsAtom).filter(({ app }) => app.pinned);
  const registry = useContext(RegistryContext);
  const preference = useAtomCommand(agentAppsEnvironment.setPreferences);
  const { environments } = useEnvironments();
  const [expanded, setExpanded] = useLocalStorage(APPS_EXPANDED_KEY, true, Schema.Boolean);
  const [deleting, setDeleting] = useState<AppTarget | null>(null);
  if (apps.length === 0) return null;
  const groups = groupAgentAppsByEnvironment(
    apps,
    (environmentId) =>
      environments.find((environment) => environment.environmentId === environmentId)?.label ?? "",
  );

  const open = ({ environmentId, app }: AppTarget, manage = false) =>
    void navigate({
      to: "/apps/$environmentId/$appId",
      params: { environmentId, appId: app.id },
      search: manage ? { manage: true } : {},
    });

  const showMenu = async (target: AppTarget, event: MouseEvent) => {
    event.preventDefault();
    const api = readLocalApi();
    if (!api) return;
    const clicked = await api.contextMenu.show(
      [
        { id: "open", label: gt({ context: "verb, opens a saved app" })`Open` },
        ...(registry.get(agentAppsEnvironment.setPreferences.permissionAtom(target.environmentId))
          ? [{ id: "unpin", label: gt`Unpin from sidebar` }]
          : []),
        { id: "rename", label: gt`Rename` },
        { id: "manage", label: gt({ context: "verb, opens an app's settings" })`Manage` },
        { id: "delete", label: gt`Delete`, destructive: true, separatorBefore: true },
      ],
      { x: event.clientX, y: event.clientY },
      contextMenuSourceOf(event),
    );
    if (clicked === "open") open(target);
    else if (clicked === "unpin")
      void preference({
        environmentId: target.environmentId,
        input: { id: target.app.id, pinned: false },
      });
    else if (clicked === "rename" || clicked === "manage") open(target, true);
    else if (clicked === "delete") setDeleting(target);
  };

  return (
    <SidebarGroup data-sidebar-apps>
      <CollapsibleSectionHeader
        expanded={expanded}
        onClick={() => setExpanded(!expanded)}
        accessory={<span className="font-normal tabular-nums">{apps.length}</span>}
        data-testid="sidebar-apps-toggle"
      >
        {gt({ context: "sidebar section, saved agent apps" })`Apps`}
      </CollapsibleSectionHeader>
      {expanded
        ? groups.map((group) => (
            <SidebarMenu key={group.environmentId} aria-label={group.label || undefined}>
              {groups.length > 1 ? (
                <li className="list-none truncate px-2 pt-1 text-3xs text-sidebar-muted-foreground uppercase">
                  {group.label}
                </li>
              ) : null}
              {group.apps.map((app) => {
                const target = { environmentId: group.environmentId, app };
                const href = `/apps/${group.environmentId}/${app.id}`;
                return (
                  <SidebarMenuItem key={app.id}>
                    <SidebarMenuButton
                      isActive={pathname === href}
                      title={app.description || app.name}
                      onClick={() => open(target)}
                      onContextMenu={(event) => void showMenu(target, event)}
                    >
                      <AppWindowIcon />
                      <span className="flex-1 truncate">{app.name}</span>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                );
              })}
            </SidebarMenu>
          ))
        : null}
      {deleting ? (
        <AgentAppDeleteDialog
          environmentId={deleting.environmentId}
          app={deleting.app}
          open
          onOpenChange={(next) => {
            if (!next) setDeleting(null);
          }}
          onDeleted={() => {
            if (pathname === `/apps/${deleting.environmentId}/${deleting.app.id}`) {
              void navigate({ to: "/apps" });
            }
          }}
        />
      ) : null}
    </SidebarGroup>
  );
}
