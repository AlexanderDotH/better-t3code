import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { AgentAppManifest, AgentAppSummary, EnvironmentId } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import * as Hash from "effect/Hash";
import { T, useGT } from "gt-react";
import {
  AppWindowIcon,
  ArrowUpRightIcon,
  DownloadIcon,
  EllipsisIcon,
  MessageSquareIcon,
  MessageSquarePlusIcon,
  PinIcon,
  PinOffIcon,
  StarIcon,
  SettingsIcon,
  Trash2Icon,
} from "lucide-react";
import { AGENT_APP_ZIP_VERSION } from "@t3tools/shared/agentUiTools";
import { useState } from "react";

import { contextMenuSourceOf } from "../../contextMenuSource";
import { readLocalApi } from "../../localApi";
import { useAtomCommand } from "../../state/use-atom-command";
import { serverEnvironment } from "../../state/server";
import { observeIntersection } from "../../lib/observeIntersection";
import { cn } from "../../lib/utils";
import { agentAppsEnvironment } from "../../state/agentApps";
import { buildThreadRouteParams } from "../../threadRoutes";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { Skeleton } from "../ui/skeleton";
import { AgentAppExportDialog } from "./AgentAppExportDialog";
import { AgentAppDeleteDialog, AgentAppManageDialog } from "./AgentAppManageDialog";
import { AgentAppPreview } from "./AgentAppPreview";
import { useAgentAppManifest } from "./useAgentApp";

const previewTints = ["from-primary/20", "from-success/15", "from-info/20", "from-warning/15"];

export function AgentAppCard({
  app,
  environmentId,
  onEdit,
}: {
  app: AgentAppSummary;
  environmentId: EnvironmentId;
  onEdit: (environmentId: EnvironmentId, manifest: AgentAppManifest) => Promise<void>;
}) {
  const gt = useGT();
  const [dialog, setDialog] = useState<"manage" | "export" | "delete" | null>(null);
  const [visibility, setVisibility] = useState<"waiting" | "visible" | "hidden">(() =>
    typeof IntersectionObserver === "undefined" ? "visible" : "waiting",
  );
  const { manifest, loadError } = useAgentAppManifest(
    environmentId,
    app.id,
    visibility === "waiting" && !dialog ? undefined : app.updatedAt,
  );
  const preference = useAtomCommand(agentAppsEnvironment.setPreferences);
  const writable = useAtomValue(agentAppsEnvironment.setPreferences.permissionAtom(environmentId));
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const version = config?.environment.capabilities.agentAppsVersion ?? 0;
  const canOrganize = writable && version >= 3;
  const canExport = version >= AGENT_APP_ZIP_VERSION;
  const exportLabel = gt({ context: "verb, saves an app as a ZIP file" })`Export`;
  const pinLabel = app.pinned ? gt`Unpin from sidebar` : gt`Pin to sidebar`;
  const starLabel = app.favorite ? gt`Remove from favorites` : gt`Add to favorites`;
  const togglePin = () =>
    void preference({ environmentId, input: { id: app.id, pinned: !app.pinned } });
  const toggleStar = () =>
    void preference({ environmentId, input: { id: app.id, favorite: !app.favorite } });
  const canDelete = useAtomValue(agentAppsEnvironment.delete.permissionAtom(environmentId));
  const params = { environmentId, appId: app.id };
  const thread = app.sourceThreadId ? scopeThreadRef(environmentId, app.sourceThreadId) : null;
  const showMenu = async (event: React.MouseEvent) => {
    const api = readLocalApi();
    if (!api || !canOrganize) return;
    event.preventDefault();
    event.stopPropagation();
    const clicked = await api.contextMenu.show(
      [
        { id: "pin", label: pinLabel },
        { id: "favorite", label: starLabel },
        {
          id: "manage",
          label: gt({ context: "verb, opens an app's settings" })`Manage`,
          separatorBefore: true,
        },
        ...(canExport ? [{ id: "export", label: exportLabel }] : []),
        ...(canDelete ? [{ id: "delete", label: gt`Delete app`, destructive: true }] : []),
      ],
      { x: event.clientX, y: event.clientY },
      contextMenuSourceOf(event),
    );
    if (clicked === "pin") togglePin();
    else if (clicked === "favorite") toggleStar();
    else if (clicked === "manage" || clicked === "export" || clicked === "delete") {
      setDialog(clicked);
    }
  };
  const closeDialog = () => setDialog(null);
  const edit = () => {
    if (manifest) void onEdit(environmentId, manifest);
  };
  return (
    <li
      onContextMenu={(event) => void showMenu(event)}
      ref={(node) => {
        if (!node) return;
        return observeIntersection(
          node,
          (entry) => {
            setVisibility((current) =>
              entry.isIntersecting ? "visible" : current === "waiting" ? current : "hidden",
            );
          },
          { rootMargin: "120px 0px" },
        );
      }}
      className="group/app relative flex min-w-0 flex-col rounded-xl border border-border bg-card shadow-xs/5 motion-safe:transition-[border-color] hover:border-input"
    >
      <div
        inert
        aria-hidden
        className={cn(
          "pointer-events-none relative mx-1.5 mt-1.5 flex aspect-[2/1] items-center justify-center overflow-hidden rounded-lg bg-muted/60 bg-linear-to-br to-transparent select-none",
          previewTints[Math.abs(Hash.string(app.id)) % previewTints.length],
        )}
      >
        {loadError ? (
          <AppWindowIcon className="size-9 text-muted-foreground/60" />
        ) : !manifest ? (
          <Skeleton shape="card" className="h-3/4 w-4/5" />
        ) : visibility === "visible" ? (
          <AgentAppPreview key={manifest.updatedAt} document={manifest.document} />
        ) : null}
      </div>
      <div className="flex flex-1 flex-col gap-1 px-4 pt-3 pb-3.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="min-w-0 truncate text-sm font-semibold">
            <Link
              to="/apps/$environmentId/$appId"
              params={params}
              className="outline-none after:absolute after:inset-0 after:rounded-xl focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring"
            >
              {app.name}
            </Link>
          </h3>
          <div className="relative -me-1 flex shrink-0 items-center">
            {app.pinned ? (
              <PinIcon aria-label={pinLabel} className="mx-1.5 size-3.5 text-muted-foreground" />
            ) : null}
            {canOrganize || app.favorite ? (
              <Button
                variant="ghost-muted"
                size="icon-sm"
                aria-label={starLabel}
                title={starLabel}
                aria-pressed={!!app.favorite}
                disabled={!canOrganize}
                onClick={toggleStar}
              >
                <StarIcon className={app.favorite ? "fill-current text-warning" : undefined} />
              </Button>
            ) : null}
            <Menu>
              <MenuTrigger
                render={
                  <Button
                    size="icon-sm"
                    variant="ghost-muted"
                    aria-label={gt`More actions for ${{ name: app.name }}`}
                  />
                }
              >
                <EllipsisIcon />
              </MenuTrigger>
              <MenuPopup align="end">
                {canOrganize ? (
                  <>
                    <MenuItem onClick={togglePin}>
                      {app.pinned ? <PinOffIcon /> : <PinIcon />}
                      {pinLabel}
                    </MenuItem>
                    <MenuItem onClick={toggleStar}>
                      <StarIcon />
                      {starLabel}
                    </MenuItem>
                    <MenuSeparator />
                  </>
                ) : null}
                <MenuItem onClick={() => setDialog("manage")}>
                  <SettingsIcon />
                  {gt({ context: "verb, opens an app's settings" })`Manage`}
                </MenuItem>
                {thread ? (
                  <MenuItem disabled={!manifest} onClick={edit}>
                    <MessageSquarePlusIcon />
                    <T>Edit in chat</T>
                  </MenuItem>
                ) : null}
                {canExport ? (
                  <MenuItem onClick={() => setDialog("export")}>
                    <DownloadIcon />
                    {exportLabel}
                  </MenuItem>
                ) : null}
                <MenuSeparator />
                <MenuItem
                  variant="destructive"
                  disabled={!canDelete}
                  onClick={() => setDialog("delete")}
                >
                  <Trash2Icon />
                  <T>Delete app</T>
                </MenuItem>
              </MenuPopup>
            </Menu>
          </div>
        </div>
        {app.description ? (
          <p className="line-clamp-2 text-xs leading-5 text-muted-foreground wrap-anywhere">
            {app.description}
          </p>
        ) : null}
        {loadError ? (
          <p className="text-xs text-destructive-foreground wrap-anywhere">{loadError}</p>
        ) : null}
        <div className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-3">
          {thread ? (
            <Link
              to="/$environmentId/$threadId"
              params={buildThreadRouteParams(thread)}
              className="relative flex items-center gap-1.5 rounded-sm text-xs text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
            >
              <MessageSquareIcon aria-hidden className="size-3.5" />
              {gt`Source chat`}
            </Link>
          ) : (
            <Button size="xs" variant="ghost-muted" disabled={!manifest} onClick={edit}>
              <MessageSquarePlusIcon />
              <T>Edit in chat</T>
            </Button>
          )}
          <Button
            size="xs"
            variant="secondary"
            render={<Link to="/apps/$environmentId/$appId" params={params} />}
          >
            {gt({ context: "verb, opens a saved app" })`Open`}
            <ArrowUpRightIcon />
          </Button>
        </div>
      </div>
      {dialog === "manage" ? (
        <AgentAppManageDialog
          environmentId={environmentId}
          app={app}
          manifest={manifest}
          open
          onOpenChange={closeDialog}
          onDeleted={closeDialog}
        />
      ) : dialog === "export" ? (
        <AgentAppExportDialog
          environmentId={environmentId}
          app={app}
          open
          onOpenChange={closeDialog}
        />
      ) : dialog === "delete" ? (
        <AgentAppDeleteDialog
          environmentId={environmentId}
          app={app}
          open
          onOpenChange={closeDialog}
        />
      ) : null}
    </li>
  );
}
