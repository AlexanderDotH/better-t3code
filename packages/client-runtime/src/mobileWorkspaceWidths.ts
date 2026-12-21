export const MOBILE_SIDEBAR_MIN_WIDTH = 280;
export const MOBILE_DETAIL_MIN_WIDTH = 320;
export const MOBILE_INSPECTOR_MIN_WIDTH = 260;
export const MOBILE_INSPECTOR_BREAKPOINT = 820;
export const MOBILE_EXPANDED_BREAKPOINT = 720;
export const MOBILE_MEDIUM_BREAKPOINT = 600;

export function mobileColumnWidth(input: {
  readonly column: "sidebar" | "inspector";
  readonly viewportWidth: number;
  readonly preferredWidth?: number | null | undefined;
  readonly defaultWidth?: number | undefined;
  readonly minimumWidth?: number | undefined;
  readonly maximumWidth?: number | undefined;
  readonly detailMinimum?: number | undefined;
}) {
  const sidebar = input.column === "sidebar";
  const width = Number.isFinite(input.viewportWidth) ? Math.max(input.viewportWidth, 0) : 0;
  const minimum =
    input.minimumWidth ?? (sidebar ? MOBILE_SIDEBAR_MIN_WIDTH : MOBILE_INSPECTOR_MIN_WIDTH);
  const maximum = Math.min(
    input.maximumWidth ?? (sidebar ? 480 : width * 0.6),
    width - (input.detailMinimum ?? MOBILE_DETAIL_MIN_WIDTH),
  );
  const fallback = input.defaultWidth ?? (sidebar ? Math.min(380, width * 0.32) : width * 0.4);
  const preferred = input.preferredWidth;
  const requested =
    preferred != null && Number.isFinite(preferred) && preferred > 0 ? preferred : fallback;
  return Math.max(minimum, Math.min(Math.floor(maximum), Math.round(requested)));
}
