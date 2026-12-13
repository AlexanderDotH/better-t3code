import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import type { AgentAppBlock } from "@t3tools/shared/agentUi";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useGT } from "gt-react-native";

import { CodeBlockHeaderButton } from "../../native/CodeBlockFrame";
import type { NativeMarkdownTextStyle } from "../../native/SelectableMarkdownText.types";
import { agentAppsAtom } from "../../state/agentApps";
import { findSameAgentApp } from "./agentApps.logic";
import type { AgentAppRouteParams } from "./AgentAppRouteScreen";

/** In a block's header: opens the saved app this block matches, when there is one. */
export function OpenSavedAppButton(props: {
  readonly block: AgentAppBlock;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly textStyle: NativeMarkdownTextStyle;
}) {
  const gt = useGT();
  const navigation =
    useNavigation<NativeStackNavigationProp<{ SettingsAgentApp: AgentAppRouteParams }>>();
  const apps = useAtomValue(agentAppsAtom);
  const existing = findSameAgentApp(
    apps.filter((entry) => entry.environmentId === props.environmentId).map((entry) => entry.app),
    props.block,
    props.threadId,
    null,
  );
  if (existing === null) return null;
  return (
    <CodeBlockHeaderButton
      icon="square.grid.2x2"
      label={gt`Open app`}
      textStyle={props.textStyle}
      onPress={() =>
        navigation.navigate("SettingsAgentApp", {
          environmentId: props.environmentId,
          appId: existing.id,
        })
      }
    />
  );
}
