import { HTML_RENDER_DEFAULT_FONTS, htmlRenderTheme } from "@t3tools/shared/htmlRender";
import { useAtomMount, useAtomValue } from "@effect/atom-react";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { useSyncExternalStore } from "react";

import { appearanceFontStack } from "../appearanceFonts";
import { isElectron } from "../env";
import { useServerConfigs } from "../state/entities";
import { previewEnvironment } from "../state/preview";
import {
  getStandardThemeColors,
  getThemeColorsForMode,
  getThemeDefinition,
  resolveThemeHalf,
  subscribeToCustomThemes,
  themeColorToHex,
  type ThemeAppearance,
  type ThemeHalves,
  type ThemePreference,
} from "../themePalette";
import { useClientSettings } from "./useSettings";
import { useTheme } from "./useTheme";

function resolveActiveThemeColors(
  theme: ThemePreference,
  halves: ThemeHalves | null,
  appearance: ThemeAppearance,
) {
  const definition = getThemeDefinition(resolveThemeHalf(theme, halves, appearance));
  return definition === null
    ? getStandardThemeColors(appearance)
    : (getThemeColorsForMode(definition, appearance) ?? definition.colors);
}

export function useHtmlRenderTheme() {
  const { theme, resolvedTheme, themeHalves } = useTheme();
  // Custom and published palettes can be edited in place, under an unchanged preference.
  const colors = useSyncExternalStore(
    subscribeToCustomThemes,
    () => resolveActiveThemeColors(theme, themeHalves, resolvedTheme),
    () => getStandardThemeColors(resolvedTheme),
  );
  const sans = useClientSettings((settings) => settings.fontFamilySans);
  const mono = useClientSettings((settings) => settings.fontFamilyCode);
  return htmlRenderTheme(
    Object.fromEntries(
      Object.entries(colors).map(([role, color]) => [role, themeColorToHex(color) ?? color]),
    ) as typeof colors,
    resolvedTheme,
    {
      sans: appearanceFontStack(sans, HTML_RENDER_DEFAULT_FONTS.sans),
      mono: appearanceFontStack(mono, HTML_RENDER_DEFAULT_FONTS.mono),
    },
  );
}

export function useThreadHtmlPreviewTheme(threadRef: ScopedThreadRef) {
  const theme = useHtmlRenderTheme();
  const config = useServerConfigs().get(threadRef.environmentId);
  useAtomMount(
    previewEnvironment.htmlPreviewTheme(
      config?.environment.capabilities.htmlPreviewTheme === true ? threadRef : null,
      theme,
    ),
  );
}

// Share one observer across all visible frames. The native window shows through only when
// both document surfaces are clear, regardless of which platform supplies the backdrop.
const transparentWindowAtom = Atom.make((get) => {
  if (!isElectron) return false;
  const surfaces = [document.documentElement, document.body];
  const preference = window.matchMedia("(prefers-reduced-transparency: reduce)");
  const read = () =>
    !preference.matches &&
    surfaces.every((element) => getComputedStyle(element).backgroundColor === "rgba(0, 0, 0, 0)");
  const update = () => get.setSelf(read());
  const observer = new MutationObserver(update);
  for (const element of surfaces) {
    observer.observe(element, { attributeFilter: ["class", "style"] });
  }
  preference.addEventListener("change", update);
  get.addFinalizer(() => {
    observer.disconnect();
    preference.removeEventListener("change", update);
  });
  return read();
}).pipe(Atom.withLabel("html-render:transparent-window"));

/** Window transparency belongs to the viewer, not to the theme sent to the server for screenshots. */
export function useEmbeddedHtmlTheme() {
  const theme = useHtmlRenderTheme();
  const transparent = useAtomValue(transparentWindowAtom);
  return transparent
    ? { ...theme, variables: { ...theme.variables, "--t3-page-background": "transparent" } }
    : theme;
}
