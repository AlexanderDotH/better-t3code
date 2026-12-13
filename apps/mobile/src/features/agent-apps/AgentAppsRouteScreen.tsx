import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useGT } from "gt-react-native";
import { LegendList } from "@legendapp/list/react-native";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AndroidScreenScaffold } from "../../components/AndroidScreenScaffold";
import { AppText as Text } from "../../components/ui/AppText";
import { EmptyState } from "../../components/ui/EmptyState";
import { ListRow } from "../../components/ui/ListRow";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { NativeStackScreenOptions } from "../../native/StackHeader";
import { agentAppsAtom, type EnvironmentAgentApp } from "../../state/agentApps";
import { environmentServerConfigsAtom } from "../../state/server";
import { useWorkspaceState } from "../../state/workspace";
import type { AgentAppRouteParams } from "./AgentAppRouteScreen";

type Row =
  | { readonly kind: "environment"; readonly key: string; readonly label: string }
  | { readonly kind: "app"; readonly key: string; readonly entry: EnvironmentAgentApp };

/** Saved agent apps of every connected environment, by environment when there are several. */
export function AgentAppsRouteScreen() {
  const gt = useGT();
  const navigation =
    useNavigation<NativeStackNavigationProp<{ SettingsAgentApp: AgentAppRouteParams }>>();
  const insets = useSafeAreaInsets();
  const apps = useAtomValue(agentAppsAtom);
  const configs = useAtomValue(environmentServerConfigsAtom);
  const { environments } = useWorkspaceState();
  const supported = [...configs.values()].some(
    (config) => config.environment.capabilities.agentAppsVersion !== undefined,
  );
  const environmentIds = [...new Set(apps.map((entry) => entry.environmentId))];
  const rows: Row[] = environmentIds.flatMap((environmentId) => [
    ...(environmentIds.length > 1
      ? [
          {
            kind: "environment" as const,
            key: `environment:${environmentId}`,
            label:
              environments.find((environment) => environment.environmentId === environmentId)
                ?.environmentLabel ?? environmentId,
          },
        ]
      : []),
    ...apps
      .filter((entry) => entry.environmentId === environmentId)
      .sort(
        (left, right) =>
          Number(!!right.app.favorite) - Number(!!left.app.favorite) ||
          left.app.name.localeCompare(right.app.name),
      )
      .map((entry) => ({ kind: "app" as const, key: `${environmentId}:${entry.app.id}`, entry })),
  ]);
  const title = gt({ context: "page title, list of saved agent apps" })`Apps`;

  return (
    <AndroidScreenScaffold title={title}>
      <NativeStackScreenOptions options={{ title }} />
      <LegendList
        renderScrollComponent={NativeScrollView}
        data={rows}
        keyExtractor={(row) => row.key}
        estimatedItemSize={64}
        recycleItems
        className="flex-1"
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{
          paddingHorizontal: 20,
          paddingTop: 16,
          paddingBottom: Math.max(insets.bottom, 16) + 16,
        }}
        ListEmptyComponent={
          <EmptyState
            title={supported ? gt`No saved apps yet` : gt`Apps are not available`}
            detail={
              supported
                ? gt`Ask an agent to build an app you want to reuse, then choose Save under it.`
                : gt`Connect to an environment that runs a recent T3 Code to see its apps.`
            }
            variant="plain"
          />
        }
        renderItem={({ item }) =>
          item.kind === "environment" ? (
            <Text className="px-1 pb-1.5 pt-4 text-xs font-t3-medium text-foreground-secondary">
              {item.label}
            </Text>
          ) : (
            <View className="overflow-hidden rounded-xl">
              <ListRow
                icon={item.entry.app.favorite ? "star.fill" : "square.grid.2x2"}
                label={item.entry.app.name}
                description={item.entry.app.description || undefined}
                onPress={() =>
                  navigation.navigate("SettingsAgentApp", {
                    environmentId: item.entry.environmentId,
                    appId: item.entry.app.id,
                  })
                }
              />
            </View>
          )
        }
        ItemSeparatorComponent={RowGap}
      />
    </AndroidScreenScaffold>
  );
}

function RowGap() {
  return <View className="h-2" />;
}
