import { useGT } from "gt-react-native";
import { View } from "react-native";

import { SettingReset } from "./SettingReset";
import { AppText as Text } from "../../../components/ui/AppText";
import { SettingsSection } from "./SettingsSection";

export function SettingsProjectOverridesSection(props: {
  readonly projectLabel: string;
  readonly page: string;
  readonly scope: { readonly id: string; readonly environment: string };
  readonly hasOverrides: boolean;
  readonly pending: boolean;
  readonly disabled?: boolean;
  readonly onClear: () => void;
}) {
  const gt = useGT();
  return (
    <SettingsSection title={gt`Project`}>
      <View className="min-h-16 flex-row items-center gap-3 px-4 py-3">
        <Text className="min-w-0 flex-1 text-base text-foreground" numberOfLines={2}>
          {props.projectLabel}
        </Text>
        {!props.pending && props.hasOverrides ? (
          <SettingReset
            label={`${props.page} · ${props.projectLabel}`}
            scope={props.scope}
            disabled={props.disabled === true}
            onReset={props.onClear}
          />
        ) : null}
      </View>
    </SettingsSection>
  );
}
