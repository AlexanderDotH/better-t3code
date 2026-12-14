import type { ReactNode } from "react";
import { ScrollView, View } from "react-native";
import { ComposerActionButton } from "../../components/ComposerToolbar";
import { useMobileInterfaceTranslator } from "../../localization/useMobileInterfaceTranslator";

export function AndroidComposerActions(props: {
  readonly expanded: boolean;
  readonly toggle: () => void;
  readonly attachments: ReactNode;
  readonly primary: ReactNode;
  readonly tools: ReactNode;
}) {
  const translator = useMobileInterfaceTranslator();
  const { expanded } = props;
  return (
    <View className="min-w-0 flex-row items-center px-1.5">
      <ComposerActionButton
        accessibilityLabel={translator.message(
          expanded ? "mobile.composer.backToWriting" : "chat.composer.moreControls",
        )}
        expanded={expanded}
        icon={expanded ? "xmark" : "slider.horizontal.3"}
        onPress={props.toggle}
        size="large"
        variant="quiet"
      />
      {/* Keep the mode control's hardware shortcut registered while the tools are hidden. */}
      <ScrollView
        horizontal
        keyboardShouldPersistTaps="always"
        showsHorizontalScrollIndicator={false}
        fadingEdgeLength={16}
        className="min-w-0 flex-1"
        style={expanded ? undefined : { display: "none" }}
        accessibilityElementsHidden={!expanded}
        importantForAccessibility={expanded ? "auto" : "no-hide-descendants"}
      >
        <View className="flex-row items-center">{props.tools}</View>
      </ScrollView>
      {!expanded ? (
        <>
          {props.attachments}
          <View className="min-w-0 flex-1 flex-row items-center justify-end">{props.primary}</View>
        </>
      ) : null}
    </View>
  );
}
