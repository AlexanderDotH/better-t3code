import {
  MOBILE_SIDEBAR_MIN_WIDTH as SPLIT_SIDEBAR_MIN_WIDTH,
  MOBILE_INSPECTOR_BREAKPOINT as FILE_INSPECTOR_MIN_VIEWPORT_WIDTH,
  MOBILE_MEDIUM_BREAKPOINT as MEDIUM_LAYOUT_MIN_WIDTH,
  MOBILE_EXPANDED_BREAKPOINT as EXPANDED_LAYOUT_MIN_WIDTH,
  MOBILE_DETAIL_MIN_WIDTH,
  MOBILE_INSPECTOR_MIN_WIDTH,
  mobileColumnWidth,
} from "@t3tools/client-runtime/mobile-workspace-widths";
import { scaledTypographyLineHeight } from "./appearancePreferences";
import { MOBILE_TYPOGRAPHY } from "./typography";
import type { NativeLayoutMetrics } from "./reserved-regions";

const SPLIT_LAYOUT_MIN_HEIGHT = 600;

export const CHAT_CONTENT_MAX_WIDTH = 960;
// Limit Android reading width for wide foldables and keyboard-open split views.
export const ANDROID_READING_MAX_WIDTH = 640;
// min-h-8 uses the 14px rem configured in metro.config.js.
export const THREAD_WORK_ROW_MIN_HEIGHT = 28;

export function deriveThreadArrangementSizing(input: {
  readonly baseFontSize: number;
  readonly fontScale: number;
}) {
  const bodyLineHeight = scaledTypographyLineHeight(MOBILE_TYPOGRAPHY.body, input.baseFontSize);
  const headerLineHeight = scaledTypographyLineHeight(
    MOBILE_TYPOGRAPHY.footnote,
    input.baseFontSize,
  );
  return {
    rowHeight: Math.max(56, Math.ceil(2 * bodyLineHeight * input.fontScale) + 10),
    headerHeight: Math.max(48, Math.ceil(headerLineHeight * input.fontScale) + 24),
  };
}

export function deriveThreadWorkLogSizing(input: {
  readonly baseFontSize: number;
  readonly fontScale: number;
}) {
  const lineHeight = scaledTypographyLineHeight(MOBILE_TYPOGRAPHY.footnote, input.baseFontSize);
  return {
    textSizeKey: `${input.baseFontSize}:${input.fontScale}`,
    estimatedRowHeight: Math.max(
      THREAD_WORK_ROW_MIN_HEIGHT,
      Math.ceil(lineHeight * input.fontScale),
    ),
    // Accessibility scaling can exceed authored line heights; leave those rows measured.
    fixedRowHeight:
      input.fontScale <= 1 && lineHeight <= THREAD_WORK_ROW_MIN_HEIGHT
        ? THREAD_WORK_ROW_MIN_HEIGHT
        : undefined,
  };
}

// The inspector keeps its own width, so the sidebar steps aside only when the page would get
// narrower than this: landscape 11" and 13" iPads keep three columns, portrait ones don't.
export const INSPECTOR_MIN_MAIN_WIDTH = MOBILE_DETAIL_MIN_WIDTH;

/**
 * The window's width class. Compact: the sidebar is the root and pages push over it. Medium: the
 * sidebar floats over the content. Expanded: the sidebar sits beside the content.
 */
export type LayoutVariant = "compact" | "medium" | "expanded";

export interface Layout {
  readonly variant: LayoutVariant;
  /** Medium or expanded: pages replace the content beside the sidebar instead of pushing. */
  readonly usesSplitView: boolean;
  readonly listPaneWidth: number | null;
  readonly listPaneGap?: number;
  readonly shellPadding: number;
}

/** The iOS split's preferred sidebar column width, which the tab bar over a page also takes. */
export function nativeSidebarColumnWidth(layout: Layout) {
  return (layout.listPaneWidth ?? 320) + (layout.listPaneGap ?? 0) / 2;
}

export interface WorkspacePaneLayout {
  readonly primarySidebarVisible: boolean;
  /** Whether the sidebar shows once a collapsed split expands; independent of the current width. */
  readonly primarySidebarWhenExpanded: boolean;
  readonly primarySidebarSuppressedByAuxiliary: boolean;
  readonly contentPaneWidth: number;
  readonly supportsAuxiliaryPane: boolean;
  readonly auxiliaryPaneVisible: boolean;
  readonly auxiliaryPaneWidth: number | null;
}

export interface FileInspectorPaneLayout {
  readonly supported: boolean;
  readonly width: number | null;
}

export function deriveLayout(input: {
  readonly width: number;
  readonly height: number;
  readonly nativeMetrics?: NativeLayoutMetrics | null;
  readonly sidebarWidth?: number | null | undefined;
  readonly nativeWorkspace?: boolean;
}): Layout {
  const { width, height } = input;
  const metrics = input.nativeMetrics;
  const usableWidth = width - (metrics?.safeArea.left ?? 0) - (metrics?.safeArea.right ?? 0);
  // UIKit retains split columns below the generic tablet breakpoint. Native
  // columns follow its size class while reserving room for both column minimums.
  // Unfolded in portrait, the inner display reports neither a side bar nor a
  // fold, only its hinge.
  const hasDuoGeometry =
    metrics &&
    (metrics.hasHinge === true ||
      metrics.verticalBarEdge !== "none" ||
      metrics.reservedRegions.some((region) => region.kind === "division"));
  const variant: LayoutVariant =
    metrics && (input.nativeWorkspace || hasDuoGeometry)
      ? metrics.horizontalSizeClass === "regular" &&
        usableWidth >= SPLIT_SIDEBAR_MIN_WIDTH + 320 &&
        (input.nativeWorkspace || height >= 400)
        ? // The native split floats its sidebar over an unfolded portrait Duo.
          usableWidth < EXPANDED_LAYOUT_MIN_WIDTH ||
          (input.nativeWorkspace === true && metrics.hasHinge === true && width < height)
          ? "medium"
          : "expanded"
        : "compact"
      : height < SPLIT_LAYOUT_MIN_HEIGHT || usableWidth < MEDIUM_LAYOUT_MIN_WIDTH
        ? "compact"
        : usableWidth >= EXPANDED_LAYOUT_MIN_WIDTH
          ? "expanded"
          : // The JavaScript iOS shell keeps the phone stack on medium windows without Duo geometry.
            metrics
            ? "compact"
            : "medium";

  if (variant === "compact") {
    return {
      variant,
      usesSplitView: false,
      listPaneWidth: null,
      shellPadding: 0,
    };
  }

  const division = metrics?.reservedRegions.find(
    (region) =>
      region.kind === "division" &&
      region.height >= height / 2 &&
      region.x - metrics.safeArea.left >= SPLIT_SIDEBAR_MIN_WIDTH &&
      width - region.x - region.width - metrics.safeArea.right >= 320,
  );
  return {
    variant,
    usesSplitView: true,
    listPaneWidth:
      division?.x ??
      mobileColumnWidth({
        column: "sidebar",
        viewportWidth: usableWidth,
        preferredWidth: input.sidebarWidth,
        ...(input.nativeWorkspace === true && variant === "medium"
          ? { defaultWidth: 350, detailMinimum: 0 }
          : {}),
      }),
    ...(division ? { listPaneGap: division.width } : {}),
    shellPadding: 0,
  };
}

export interface VerticalHinge {
  readonly x: number;
  readonly width: number;
}

/**
 * Moves the list/detail split onto a book-posture hinge so neither pane straddles the crease.
 * `leadingWidth` is chrome left of the list pane, such as the Android navigation rail.
 */
export function alignListPaneToHinge(input: {
  readonly layout: Layout;
  readonly hinge: VerticalHinge | null;
  readonly viewportWidth: number;
  readonly leadingWidth: number;
}): Layout {
  const { layout, hinge } = input;
  if (!hinge || !layout.usesSplitView) return layout;
  const listPaneWidth = hinge.x - input.leadingWidth;
  if (
    listPaneWidth < SPLIT_SIDEBAR_MIN_WIDTH ||
    input.viewportWidth - hinge.x - hinge.width < 320
  ) {
    return layout;
  }
  return { ...layout, listPaneWidth, listPaneGap: hinge.width };
}

/**
 * Whether the workspace root must keep the primary sidebar open. Native split
 * columns keep a sidebar toggle in the empty detail header, so only they may
 * collapse it there. Compact layouts stay pinned so a reveal request (such as
 * focusing search) cannot flip the saved preference for a later split view.
 */
/** Home's list, or the Settings list in its place, with no detail selected. */
export function isWorkspaceListPath(pathname: string): boolean {
  return pathname === "/" || pathname === "/settings";
}

export function isPrimarySidebarPinned(input: {
  readonly pathname: string;
  readonly nativeWorkspace: boolean;
  readonly usesSplitView: boolean;
}): boolean {
  return isWorkspaceListPath(input.pathname) && !(input.nativeWorkspace && input.usesSplitView);
}

export function deriveWorkspacePaneLayout(input: {
  readonly layout: Layout;
  readonly viewportWidth: number;
  /** Width UIKit keeps out of its columns, such as the Duo's system bar. */
  readonly horizontalSafeArea?: number;
  readonly nativeWorkspace?: boolean;
  /** Whether the sidebar floats over the content rather than taking its room; medium by default. */
  readonly primarySidebarFloats?: boolean;
  readonly primarySidebarPreferredVisible: boolean;
  readonly auxiliaryPanePreferredVisible: boolean;
  readonly auxiliaryPanePreferredWidth?: number;
  readonly leadingWidth?: number;
  /** The native inspector column's width; UIKit lays it out, not this layout. */
  readonly nativeInspectorWidth?: number;
}): WorkspacePaneLayout {
  const viewportWidth = Math.max(0, input.viewportWidth);
  const floats = input.primarySidebarFloats ?? input.layout.variant === "medium";
  const preferredPrimarySidebarVisible =
    input.layout.usesSplitView && input.primarySidebarPreferredVisible;
  const preferredPrimarySidebarWidth =
    preferredPrimarySidebarVisible && !floats
      ? (input.layout.listPaneWidth ?? 0) + (input.layout.listPaneGap ?? 0)
      : 0;
  const fileInspector = deriveFileInspectorPaneLayout({
    layout: input.layout,
    viewportWidth,
    preferredWidth: input.auxiliaryPanePreferredWidth,
    leadingWidth: input.leadingWidth,
  });
  const auxiliaryPaneVisible = fileInspector.supported && input.auxiliaryPanePreferredVisible;
  const inspectorWidth = input.nativeWorkspace
    ? (input.nativeInspectorWidth ?? null)
    : fileInspector.width;
  const primarySidebarSuppressedByAuxiliary =
    preferredPrimarySidebarVisible &&
    !floats &&
    auxiliaryPaneVisible &&
    inspectorWidth !== null &&
    input.layout.listPaneWidth !== null &&
    viewportWidth -
      (input.nativeWorkspace ? (input.horizontalSafeArea ?? 0) : 0) -
      input.layout.listPaneWidth -
      (input.layout.listPaneGap ?? 0) -
      inspectorWidth <
      INSPECTOR_MIN_MAIN_WIDTH;
  const primarySidebarVisible =
    preferredPrimarySidebarVisible && !primarySidebarSuppressedByAuxiliary;
  const primarySidebarWidth = primarySidebarVisible ? preferredPrimarySidebarWidth : 0;

  return {
    primarySidebarVisible,
    primarySidebarWhenExpanded: input.primarySidebarPreferredVisible,
    primarySidebarSuppressedByAuxiliary,
    contentPaneWidth: Math.max(0, viewportWidth - primarySidebarWidth),
    supportsAuxiliaryPane: fileInspector.supported,
    auxiliaryPaneVisible,
    auxiliaryPaneWidth: fileInspector.width,
  };
}

/**
 * UIKit drops the inspector column, and refuses to show it again, once the page beside it would
 * fall under its minimum inside the safe area (the Duo's system bar takes width from the window).
 */
export function nativeInspectorColumnWidth(input: {
  readonly viewportWidth: number;
  readonly horizontalSafeArea: number;
  readonly fraction: number;
}) {
  const { viewportWidth } = input;
  const maxWidth = Math.min(
    viewportWidth * 0.6,
    viewportWidth - input.horizontalSafeArea - INSPECTOR_MIN_MAIN_WIDTH,
  );
  return Math.max(260, Math.min(maxWidth, viewportWidth * input.fraction));
}

export function deriveFileInspectorPaneLayout(input: {
  readonly layout: Layout;
  readonly viewportWidth: number;
  readonly preferredWidth?: number;
  readonly leadingWidth?: number;
}): FileInspectorPaneLayout {
  const viewportWidth = Math.max(0, input.viewportWidth);
  const supported =
    input.layout.usesSplitView &&
    viewportWidth + (input.leadingWidth ?? 0) >= FILE_INSPECTOR_MIN_VIEWPORT_WIDTH &&
    viewportWidth >= MOBILE_DETAIL_MIN_WIDTH + MOBILE_INSPECTOR_MIN_WIDTH;

  return {
    supported,
    width: supported
      ? constrainAuxiliaryPaneWidth({
          preferredWidth: input.preferredWidth ?? viewportWidth * 0.4,
          viewportWidth,
        })
      : null,
  };
}

/**
 * Sized against the whole workspace, like the iOS inspector: the sidebar steps aside when the
 * page would get too narrow, so the sidebar never caps how wide the inspector can grow.
 */
export function constrainAuxiliaryPaneWidth(input: {
  readonly preferredWidth: number;
  readonly viewportWidth: number;
}): number {
  return mobileColumnWidth({
    column: "inspector",
    viewportWidth: input.viewportWidth,
    preferredWidth: input.preferredWidth,
    defaultWidth: MOBILE_INSPECTOR_MIN_WIDTH,
  });
}

export function deriveCenteredContentHorizontalPadding(input: {
  readonly viewportWidth: number;
  readonly maxContentWidth: number | null;
  readonly minimumPadding: number;
}): number {
  const viewportWidth = Number.isFinite(input.viewportWidth) ? Math.max(0, input.viewportWidth) : 0;
  const minimumPadding = Number.isFinite(input.minimumPadding)
    ? Math.max(0, input.minimumPadding)
    : 0;

  if (
    input.maxContentWidth === null ||
    !Number.isFinite(input.maxContentWidth) ||
    input.maxContentWidth <= 0
  ) {
    return minimumPadding;
  }

  return minimumPadding + Math.max(0, (viewportWidth - input.maxContentWidth) / 2);
}
