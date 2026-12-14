import type { AgentAppPermission } from "@t3tools/contracts";
import { agentAppPermissionText } from "@t3tools/shared/agentAppPermissionsCopy";
import { useGT, useMessages } from "gt-react-native";
import { View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";

/** What an app asks to read and send, in plain words, for the user to approve. */
export function AgentAppPermissionList(props: {
  readonly permissions: ReadonlyArray<AgentAppPermission>;
  /** The ones an update asks for on top of what the saved app may do. */
  readonly added: ReadonlyArray<AgentAppPermission>;
  readonly models: ReadonlyArray<string>;
}) {
  const gt = useGT();
  const m = useMessages();
  const { models } = props;
  return (
    <View className="gap-2 rounded-md border border-warning-border p-2.5">
      <Text className="text-xs text-foreground-muted">{gt`It asks for permission to:`}</Text>
      {props.permissions.map((permission) => {
        const { title, detail } = agentAppPermissionText(permission, m);
        return (
          <View key={permission} className="flex-row items-start gap-1.5">
            <SymbolView
              name="lock"
              size={13}
              tintColorClassName="accent-warning-foreground"
              type="monochrome"
            />
            <View className="min-w-0 flex-1 gap-0.5">
              <Text className="text-xs font-t3-medium text-foreground">
                {title}
                {props.added.includes(permission) ? (
                  <Text className="text-xs font-t3-medium text-warning-foreground">
                    {` · ${gt({ context: "badge, a permission the saved app did not have" })`New`}`}
                  </Text>
                ) : null}
              </Text>
              <Text className="text-xs text-foreground-muted">{detail}</Text>
            </View>
          </View>
        );
      })}
      {models.length > 0 && props.permissions.some((permission) => permission !== "archive") ? (
        <Text className="text-xs text-foreground-muted">
          {gt`AI model: ${{ models: models.join(", ") }}`}
        </Text>
      ) : null}
    </View>
  );
}
