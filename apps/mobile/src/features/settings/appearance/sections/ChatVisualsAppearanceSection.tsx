import { DEFAULT_CHAT_VISUAL_MODE } from "@t3tools/contracts";
import { SyncedSettingReset } from "../../components/SyncedSettingReset";
import { SettingReset } from "../../components/SettingReset";
import {
  DEFAULT_CLEAN_BETTER_T3_SETTINGS_V1,
  resolveBetterT3FeatureFlag,
} from "@t3tools/contracts";
import { Pressable, View } from "react-native";

import { AppText as Text } from "../../../../components/ui/AppText";
import { SymbolView } from "../../../../components/ui/AppSymbol";
import { SettingsSwitchRow } from "../../components/SettingsSwitchRow";
import { SettingsSection } from "../../components/SettingsSection";
import { useAppearancePreferences } from "../AppearancePreferencesProvider";
import { chatVisualModeOptions, chatVisualModeSyncMessages } from "../chatVisualsAppearance";
import { useMobileInterfaceTranslator } from "../../../../localization/useMobileInterfaceTranslator";
import { ChatPresentationSettingsPreview } from "../components/SettingsPreviews";

export function ChatVisualsAppearanceSection() {
  const translator = useMobileInterfaceTranslator();
  const {
    chatVisualMode,
    chatVisualModeSyncStatus,
    isReady,
    setChatVisualMode,
    presentationMotion,
    presentationAnimationSpeed,
    setPresentationMotion,
  } = useAppearancePreferences();
  const defaultMotion = resolveBetterT3FeatureFlag(
    DEFAULT_CLEAN_BETTER_T3_SETTINGS_V1,
    "chat.presentationMotion",
  );
  const messages = chatVisualModeSyncMessages(chatVisualModeSyncStatus, translator.message);

  return (
    <SettingsSection card title={translator.message("mobile.appearance.chatVisuals")}>
      {chatVisualModeOptions(translator.message).map((option, index) => (
        <Pressable
          key={option.mode}
          accessibilityRole="radio"
          accessibilityState={{
            checked: chatVisualMode === option.mode,
            disabled: !isReady,
          }}
          accessibilityHint={option.description}
          disabled={!isReady}
          onPress={() => setChatVisualMode(option.mode)}
          className={
            index === 0
              ? "flex-row items-center gap-4 p-4"
              : "flex-row items-center gap-4 border-t border-border-subtle p-4"
          }
        >
          <View className="min-w-0 flex-1 gap-1">
            <Text className="text-lg text-foreground">{option.label}</Text>
            <Text className="text-sm leading-normal text-foreground-muted">
              {option.description}
            </Text>
          </View>
          {chatVisualMode === option.mode ? (
            <SymbolView
              name="checkmark"
              size={18}
              tintColorClassName={"accent-icon"}
              type="monochrome"
              weight="semibold"
            />
          ) : null}
        </Pressable>
      ))}

      {chatVisualMode !== DEFAULT_CHAT_VISUAL_MODE ? (
        <SyncedSettingReset
          label={translator.message("mobile.appearance.chatVisuals")}
          disabled={!isReady}
          keys={["chatVisualModeSyncRecordV2", "chatVisualModeSyncRecord"]}
          status={chatVisualModeSyncStatus}
          onReset={() => setChatVisualMode(DEFAULT_CHAT_VISUAL_MODE)}
        />
      ) : null}
      <SettingsSwitchRow
        disabled={!isReady}
        icon="bubble.left.and.bubble.right"
        label={translator.message("betterT3.chat.presentationMotion.label")}
        subtitle={translator.message("mobile.appearance.presentationMotionDescription")}
        onValueChange={setPresentationMotion}
        value={presentationMotion}
      />
      {presentationMotion !== defaultMotion ? (
        <SettingReset
          label={translator.message("betterT3.chat.presentationMotion.label")}
          disabled={!isReady}
          onReset={() => setPresentationMotion(defaultMotion)}
        />
      ) : null}
      <ChatPresentationSettingsPreview
        mode={chatVisualMode}
        motion={presentationMotion}
        speed={presentationAnimationSpeed}
      />
      {messages.length > 0 ? (
        <View className="gap-1 border-t border-border-subtle p-4">
          {messages.map((message) => (
            <Text key={message} className="text-sm leading-normal text-foreground-muted">
              {message}
            </Text>
          ))}
        </View>
      ) : null}
    </SettingsSection>
  );
}
