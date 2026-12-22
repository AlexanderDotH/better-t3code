import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import type { AgentAppBlock } from "@t3tools/shared/agentUi";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useGT } from "gt-react-native";

import { CodeBlockHeaderButton } from "../../native/CodeBlockFrame";
import type { NativeMarkdownTextStyle } from "../../native/SelectableMarkdownText.types";
import { agentAppsAtom } from "../../state/agentApps";
import { resolveAgentAppSaveTarget } from "@t3tools/shared/agentUi";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useThreadShell } from "../../state/entities";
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
  const thread = useThreadShell(scopeThreadRef(props.environmentId, props.threadId));
  const { app: existing } = resolveAgentAppSaveTarget(
    apps.filter((entry) => entry.environmentId === props.environmentId).map((entry) => entry.app),
    props.block,
    props.threadId,
    thread?.editedAppId ?? null,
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
