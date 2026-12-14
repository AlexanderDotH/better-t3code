import { useAtomValue } from "@effect/atom-react";
import { T, useGT } from "gt-react";
import { PuzzleIcon, SearchIcon, StarIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { isElectron } from "~/env";
import { workspaceAreaProps } from "../../lib/workspaceFocus";
import { agentAppCatalogAtom, agentAppsEnvironment } from "../../state/agentApps";
import { useEnvironments } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import type { EnvironmentId } from "@t3tools/contracts";
import { Alert, AlertDescription, AlertAction } from "../ui/alert";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "../ui/empty";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../ui/input-group";
import { SidebarInset } from "../ui/sidebar";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../WorkspaceBreadcrumb";
import { WorkspacePageContainer } from "../WorkspacePageContainer";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { AgentAppCard } from "./AgentAppCard";
import { AgentAppImport } from "./AgentAppImport";
import { groupAgentAppsByEnvironment } from "./agentApps.logic";
import { useEditAgentAppInChat } from "./useAgentApp";

function AppListError({ environmentId, label }: { environmentId: EnvironmentId; label: string }) {
  const gt = useGT();
  const list = useEnvironmentQuery(agentAppsEnvironment.list({ environmentId, input: {} }));
  return (
    <Alert variant="error">
      <AlertDescription>
        <strong>{label}</strong> {list.error}
      </AlertDescription>
      <AlertAction>
        <Button variant="outline" size="xs" onClick={list.refresh}>{gt`Retry`}</Button>
      </AlertAction>
    </Alert>
  );
}

export function AgentAppsPage() {
  const gt = useGT();
  const editInChat = useEditAgentAppInChat();
  const { apps, pending, failed } = useAtomValue(agentAppCatalogAtom);
  const { environments, isReady } = useEnvironments();
  const [query, setQuery] = useState("");
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const search = query.trim().toLocaleLowerCase();
  const labelOf = (environmentId: EnvironmentId) =>
    environments.find((environment) => environment.environmentId === environmentId)?.label ||
    environmentId;
  const groups = groupAgentAppsByEnvironment(apps, labelOf);
  const filtered = groups
    .map((group) => ({
      ...group,
      apps: group.apps
        .filter((app) => !favoritesOnly || app.favorite)
        .filter(
          (app) =>
            !search ||
            [app.name, app.description, group.label].some((value) =>
              value.toLocaleLowerCase().includes(search),
            ),
        ),
    }))
    .filter((group) => group.apps.length > 0);

  return (
    <SidebarInset
      {...workspaceAreaProps("apps", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <div className="window-surface flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        <WorkspacePageHeader
          electron={isElectron}
          className="window-surface relative bg-background"
        >
          <WorkspaceBreadcrumb ariaLabel={gt`Apps breadcrumb`}>
            <WorkspaceBreadcrumbItem current>
              <h1 className="flex items-center gap-2">
                <PuzzleIcon aria-hidden className="size-4 text-icon-muted" />
                <T context="page title, list of saved agent apps">Apps</T>
              </h1>
            </WorkspaceBreadcrumbItem>
          </WorkspaceBreadcrumb>
        </WorkspacePageHeader>
        <div className="topbar-scroll-fade scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto">
          <WorkspacePageContainer width="expanded" className="min-h-full gap-5">
            {failed.map((environmentId) => (
              <AppListError
                key={environmentId}
                environmentId={environmentId}
                label={labelOf(environmentId)}
              />
            ))}
            {apps.length === 0 && (pending || !isReady) ? (
              <Empty>
                <EmptyDescription>
                  <T>Loading…</T>
                </EmptyDescription>
              </Empty>
            ) : apps.length === 0 && failed.length > 0 ? null : apps.length === 0 ? (
              <Empty>
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <PuzzleIcon />
                  </EmptyMedia>
                  <EmptyTitle>{gt`Saved apps`}</EmptyTitle>
                  <EmptyDescription>
                    <T>
                      No apps yet. Ask an agent for an app or tool you want to reuse, then save it
                      from the chat.
                    </T>
                  </EmptyDescription>
                </EmptyHeader>
                <EmptyContent>
                  <AgentAppImport />
                </EmptyContent>
              </Empty>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 className="flex items-center gap-2 text-xl font-semibold">
                    {gt`Saved apps`}
                    <Badge variant="secondary">{apps.length}</Badge>
                  </h2>
                  <div className="flex w-full min-w-0 items-center gap-2 sm:w-auto">
                    <Button
                      size="sm"
                      variant={favoritesOnly ? "secondary" : "outline"}
                      aria-pressed={favoritesOnly}
                      onClick={() => setFavoritesOnly(!favoritesOnly)}
                    >
                      <StarIcon
                        className={favoritesOnly ? "fill-current text-warning" : undefined}
                      />
                      {gt`Favorites`}
                    </Button>
                    <AgentAppImport />
                    <div className="min-w-0 flex-1 sm:w-64">
                      <InputGroup>
                        <InputGroupAddon>
                          <SearchIcon aria-hidden />
                        </InputGroupAddon>
                        <InputGroupInput
                          type="search"
                          aria-label={gt`Search apps`}
                          placeholder={gt`Search apps`}
                          value={query}
                          onValueChange={setQuery}
                        />
                        {query ? (
                          <InputGroupAddon align="inline-end">
                            <Button
                              variant="ghost-muted"
                              size="icon-xs"
                              aria-label={gt`Clear search`}
                              onClick={() => setQuery("")}
                            >
                              <XIcon />
                            </Button>
                          </InputGroupAddon>
                        ) : null}
                      </InputGroup>
                    </div>
                  </div>
                </div>
                {filtered.length === 0 ? (
                  <Empty size="compact">
                    <EmptyDescription>{gt`No results found.`}</EmptyDescription>
                  </Empty>
                ) : null}
                {filtered.map((group) => (
                  <section key={group.environmentId} className="flex flex-col gap-3">
                    {groups.length > 1 ? (
                      <h2 className="truncate text-sm font-medium text-muted-foreground">
                        {group.label}
                      </h2>
                    ) : null}
                    <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,17rem),1fr))] gap-4">
                      {group.apps.map((app) => (
                        <AgentAppCard
                          key={app.id}
                          app={app}
                          environmentId={group.environmentId}
                          onEdit={editInChat}
                        />
                      ))}
                    </ul>
                  </section>
                ))}
              </>
            )}
          </WorkspacePageContainer>
        </div>
      </div>
    </SidebarInset>
  );
}
