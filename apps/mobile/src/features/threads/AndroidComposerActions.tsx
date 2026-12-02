import { useState, type ReactNode } from "react";
import { ScrollView, View } from "react-native";
import { ComposerActionButton } from "../../components/ComposerToolbar";
import { useMobileInterfaceTranslator } from "../../localization/useMobileInterfaceTranslator";

export function AndroidComposerActions(props: {
  readonly attachments: ReactNode;
  readonly primary: ReactNode;
  readonly tools: ReactNode;
  readonly dictating: boolean;
}) {
  const translator = useMobileInterfaceTranslator();
  const [expanded, setExpanded] = useState(false);
  const showTools = expanded && !props.dictating;
  return (
    <View className="min-w-0 flex-1 flex-row items-center">
      <ComposerActionButton
        accessibilityLabel={translator.message(
          showTools ? "mobile.composer.backToWriting" : "chat.composer.moreControls",
        )}
        expanded={showTools}
        disabled={props.dictating}
        icon={showTools ? "xmark" : "slider.horizontal.3"}
        onPress={() => setExpanded(!showTools)}
        size="large"
        variant="quiet"
      />
      {/* Keep the mode control's hardware shortcut registered on both sides of the toolbar. */}
      <ScrollView
        horizontal
        keyboardShouldPersistTaps="always"
        showsHorizontalScrollIndicator={false}
        fadingEdgeLength={16}
        className="min-w-0 flex-1"
        style={showTools ? undefined : { display: "none" }}
        accessibilityElementsHidden={!showTools}
        importantForAccessibility={showTools ? "auto" : "no-hide-descendants"}
      >
        <View className="flex-row items-center">{props.tools}</View>
      </ScrollView>
      {!showTools ? (
        <>
          {props.attachments}
          <View className="min-w-0 flex-1 flex-row items-center justify-end">{props.primary}</View>
        </>
      ) : null}
    </View>
  );
}
