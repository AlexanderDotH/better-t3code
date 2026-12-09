import { useAtomValue } from "@effect/atom-react";
import { orderPinnedEnvironmentsFirst } from "@t3tools/client-runtime/state/presentation";
import type { EnvironmentId } from "@t3tools/contracts";
import * as Arr from "effect/Array";
import * as Order from "effect/Order";
import { useFocusEffect } from "@react-navigation/native";
import { useCallback, useMemo, useState } from "react";

import { environmentCatalog } from "../../connection/catalog";
import { useSavedRemoteConnections } from "../../state/use-remote-environment-registry";
import { useArchivedThreadListActions } from "../home/useThreadListActions";
import {
  ArchivedThreadsScreen,
  type ArchivedThreadsHeaderEnvironment,
} from "./ArchivedThreadsScreen";
import { useMobileProjectGroupingSettings } from "../../state/project-grouping";
import {
  buildArchivedProjectScopes,
  buildArchivedThreadGroups,
  type ArchivedThreadSortOrder,
} from "./archivedThreadList";
import {
  refreshArchivedThreadsForEnvironment,
  useArchivedThreadSnapshots,
} from "./useArchivedThreadSnapshots";

export function ArchivedThreadsRouteScreen() {
  const { savedConnectionsById } = useSavedRemoteConnections();
  const catalogEntries = useAtomValue(environmentCatalog.catalogValueAtom).entries;
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedEnvironmentId, setSelectedEnvironmentId] = useState<EnvironmentId | null>(null);
  const groupingSettings = useMobileProjectGroupingSettings();
  const [selectedProjectKey, setSelectedProjectKey] = useState<string | null>(null);
  const [sortOrder, setSortOrder] = useState<ArchivedThreadSortOrder>("newest");
  const environments = useMemo<ReadonlyArray<ArchivedThreadsHeaderEnvironment>>(
    () =>
      orderPinnedEnvironmentsFirst(
        Arr.sort(
          Object.values(savedConnectionsById).map((connection) => ({
            environmentId: connection.environmentId,
            label: connection.environmentLabel,
            isPinned: catalogEntries.get(connection.environmentId)?.pinned === true,
          })),
          Order.mapInput(Order.String, (environment: ArchivedThreadsHeaderEnvironment) =>
            environment.label.toLocaleLowerCase(),
          ),
        ),
        (environment) => environment.isPinned,
      ),
    [catalogEntries, savedConnectionsById],
  );
  const environmentIds = useMemo(
    () => environments.map((environment) => environment.environmentId),
    [environments],
  );
  const environmentLabels = useMemo(
    () =>
      Object.fromEntries(
        environments.map((environment) => [environment.environmentId, environment.label]),
      ),
    [environments],
  );
  const { error, isLoading, refresh, snapshots } = useArchivedThreadSnapshots(environmentIds);
  const groups = useMemo(
    () =>
      buildArchivedThreadGroups({
        snapshots,
        environmentLabels,
        environmentId: selectedEnvironmentId,
        projectKey: selectedProjectKey,
        projectGroupingSettings: groupingSettings,
        searchQuery,
        sortOrder,
      }),
    [
      environmentLabels,
      searchQuery,
      selectedEnvironmentId,
      selectedProjectKey,
      groupingSettings,
      snapshots,
      sortOrder,
    ],
  );
  const projectScopes = useMemo(
    () =>
      buildArchivedProjectScopes({
        snapshots,
        environmentId: selectedEnvironmentId,
        projectGroupingSettings: groupingSettings,
      }),
    [snapshots, selectedEnvironmentId, groupingSettings],
  );
  const resolvedProjectKey = projectScopes.some((scope) => scope.key === selectedProjectKey)
    ? selectedProjectKey
    : null;
  const refreshChangedEnvironment = (thread: { readonly environmentId: EnvironmentId }) => {
    refreshArchivedThreadsForEnvironment(thread.environmentId);
  };
  const { unarchiveThread, confirmDeleteThread } =
    useArchivedThreadListActions(refreshChangedEnvironment);

  useFocusEffect(
    useCallback(() => {
      refresh();
    }, [refresh]),
  );

  return (
    <ArchivedThreadsScreen
      environments={environments}
      error={error}
      groups={groups}
      projects={projectScopes.map((scope) => ({ key: scope.key, title: scope.title }))}
      selectedProjectKey={resolvedProjectKey}
      onProjectChange={setSelectedProjectKey}
      isLoading={isLoading}
      onDeleteThread={confirmDeleteThread}
      onEnvironmentChange={setSelectedEnvironmentId}
      onRefresh={refresh}
      onSearchQueryChange={setSearchQuery}
      onSortOrderChange={setSortOrder}
      onUnarchiveThread={unarchiveThread}
      searchQuery={searchQuery}
      selectedEnvironmentId={selectedEnvironmentId}
      sortOrder={sortOrder}
    />
  );
}
