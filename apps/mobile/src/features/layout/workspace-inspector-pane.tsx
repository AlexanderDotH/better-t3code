import { useEffect } from "react";
import Animated, {
  cubicBezier,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";

import type { WorkspacePaneLayout } from "../../lib/layout";
import { WORKSPACE_PANE_TIMING } from "./workspace-pane-animation";
import { WorkspacePaneDivider } from "./workspace-pane-divider";
import { InspectorPanes } from "./inspector-host";
import type { InspectorContent } from "./inspector-panes";

// CSS form of WORKSPACE_PANE_TIMING's Easing.inOut(Easing.cubic).
const PANE_EASING = cubicBezier(0.65, 0, 0.35, 1);

/** Pass layout props to avoid an import cycle with AdaptiveWorkspaceLayout. */
export function WorkspaceInspectorPane(props: {
  readonly renderedInspectorWidth: SharedValue<number>;
  readonly active?: boolean;
  readonly onClose: () => void;
  readonly onClosed?: () => void;
  readonly panes: WorkspacePaneLayout;
  readonly content: InspectorContent | undefined;
  readonly availableWidth: number;
}) {
  const { panes } = props;
  const inspectorWidth = panes.auxiliaryPaneWidth;
  const inspectorSupported = props.content !== undefined && inspectorWidth !== null;
  const inspectorVisible =
    inspectorSupported && panes.auxiliaryPaneVisible && (props.active ?? true);

  const inspectorProgress = useSharedValue(inspectorVisible ? 1 : 0);
  const { renderedInspectorWidth } = props;
  const reduceMotion = useReducedMotion();

  const onClosed = props.onClosed;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- animates the Reanimated inspector progress and width shared values when visibility or width changes
  useEffect(() => {
    inspectorProgress.set(
      withTiming(inspectorVisible ? 1 : 0, WORKSPACE_PANE_TIMING, (finished) => {
        if (finished === true && !inspectorVisible && onClosed !== undefined) {
          runOnJS(onClosed)();
        }
      }),
    );
    const targetWidth = inspectorVisible ? (inspectorWidth ?? 0) : 0;
    renderedInspectorWidth.set(withTiming(targetWidth, WORKSPACE_PANE_TIMING));
  }, [inspectorProgress, inspectorVisible, inspectorWidth, onClosed, renderedInspectorWidth]);

  const inspectorStyle = useAnimatedStyle(
    () => ({
      opacity: inspectorProgress.value,
      transform: [{ translateX: (1 - inspectorProgress.value) * 24 }],
      width: renderedInspectorWidth.value,
    }),
    [],
  );
  // A hidden pane takes its width at once; a visible one eases with the column.
  const inspectorContentStyle = {
    width: inspectorWidth ?? 0,
    transitionProperty: "width",
    transitionDuration: !inspectorVisible || reduceMotion ? 0 : WORKSPACE_PANE_TIMING.duration,
    transitionTimingFunction: PANE_EASING,
  } as const;
  return (
    <>
      {inspectorVisible ? (
        <WorkspacePaneDivider
          column="inspector"
          currentWidth={inspectorWidth}
          availableWidth={props.availableWidth}
        />
      ) : null}
      {inspectorSupported ? (
        <Animated.View
          className="shrink-0 overflow-hidden"
          accessibilityElementsHidden={!inspectorVisible}
          collapsable={false}
          importantForAccessibility={inspectorVisible ? "auto" : "no-hide-descendants"}
          pointerEvents={inspectorVisible ? "auto" : "none"}
          style={inspectorStyle}
        >
          <Animated.View className="flex-1" style={inspectorContentStyle}>
            <InspectorPanes content={props.content} onClose={props.onClose} />
          </Animated.View>
        </Animated.View>
      ) : null}
    </>
  );
}
