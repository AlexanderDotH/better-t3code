import { useAtomSet } from "@effect/atom-react";
import { mobileColumnWidth } from "@t3tools/client-runtime/mobile-workspace-widths";
import { useEffectEvent, useState } from "react";
import { useGT } from "gt-react-native";
import { Platform, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, { runOnJS, useAnimatedStyle, useSharedValue } from "react-native-reanimated";
import { updateMobilePreferencesAtom } from "../../state/preferences";

const ACCESSIBILITY_RESIZE_STEP = 24;
const HANDLE_SIZE = Platform.OS === "android" ? 48 : 44;

export function WorkspacePaneDivider(props: {
  readonly column: "sidebar" | "inspector";
  readonly currentWidth: number;
  readonly availableWidth: number;
}) {
  const gt = useGT();
  const save = useAtomSet(updateMobilePreferencesAtom);
  const { column, currentWidth, availableWidth } = props;
  const sidebar = column === "sidebar";
  const offset = useSharedValue(0);
  const commit = (translationX: number | null) => {
    const next =
      translationX === null
        ? null
        : mobileColumnWidth({
            column,
            viewportWidth: availableWidth,
            preferredWidth: Math.max(1, currentWidth + translationX * (sidebar ? 1 : -1)),
          });
    save(sidebar ? { workspaceSidebarWidth: next } : { workspaceInspectorWidth: next });
  };
  // Only the grip tracks the finger. Reflowing a long chat for every pan event stalls the list.
  const onCommit = useEffectEvent(commit);
  const [gesture] = useState(() =>
    Gesture.Exclusive(
      Gesture.Pan()
        .activeOffsetX([-4, 4])
        .failOffsetY([-24, 24])
        .onUpdate((event) => {
          offset.set(event.translationX);
        })
        .onEnd((event, success) => {
          if (success) runOnJS(onCommit)(event.translationX);
        })
        .onFinalize(() => {
          offset.set(0);
        }),
      Gesture.Tap()
        .numberOfTaps(2)
        .onEnd((_event, success) => {
          if (success) runOnJS(onCommit)(null);
        }),
    ),
  );
  const grip = useAnimatedStyle(() => ({ transform: [{ translateX: offset.value }] }));
  return (
    <GestureDetector gesture={gesture}>
      <Animated.View
        accessible
        className="z-[100] items-center justify-center self-center"
        style={[{ width: HANDLE_SIZE, height: 72, marginHorizontal: -HANDLE_SIZE / 2 }, grip]}
        accessibilityRole="adjustable"
        accessibilityLabel={sidebar ? gt`Resize sidebar` : gt`Resize inspector`}
        accessibilityHint={gt`Drag to resize. Double-tap to reset the width.`}
        accessibilityValue={{
          now: Math.round(currentWidth),
          text: gt`${{ width: Math.round(currentWidth) }} points wide`,
        }}
        accessibilityActions={[
          { name: "increment", label: gt`Make pane wider` },
          { name: "decrement", label: gt`Make pane narrower` },
          { name: "activate", label: gt`Reset width` },
        ]}
        onAccessibilityAction={({ nativeEvent }) => {
          const direction = sidebar ? 1 : -1;
          if (nativeEvent.actionName === "activate") commit(null);
          if (nativeEvent.actionName === "increment") commit(direction * ACCESSIBILITY_RESIZE_STEP);
          if (nativeEvent.actionName === "decrement")
            commit(-direction * ACCESSIBILITY_RESIZE_STEP);
        }}
      >
        <View className="h-8 w-1 rounded-full bg-foreground-muted" />
      </Animated.View>
    </GestureDetector>
  );
}
