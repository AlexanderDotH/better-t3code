import type { ReactNode } from "react";
import { View } from "react-native";

export function AndroidComposerActions(props: {
  readonly leading: ReactNode;
  readonly primary: ReactNode;
  readonly model: ReactNode;
  readonly runtime: ReactNode;
}) {
  return (
    <View className="min-w-0 flex-row items-center px-1">
      {props.leading}
      <View className="min-w-0 flex-1 flex-row items-center">
        {props.model}
        {props.runtime}
      </View>
      <View className="shrink-0 flex-row items-center">{props.primary}</View>
    </View>
  );
}
