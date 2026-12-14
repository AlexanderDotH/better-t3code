import { setCurrentInterfaceLocale } from "../../../localization/currentInterfaceTranslator";
import {
  DEFAULT_CLEAN_BETTER_T3_SETTINGS_V1,
  resolveBetterT3FeatureFlag,
  type ChatVisualMode,
  type ProjectThreadPreviewCount,
} from "@t3tools/contracts";
import { resolveChatPresentation } from "@t3tools/client-runtime/chat-presentation";
import { resolveInterfaceLocale } from "@t3tools/shared/interfaceLanguage";
import { useChatVisualModeSync } from "../../../state/use-chat-visual-mode-sync";
import { useProjectThreadPreviewSync } from "../../../state/use-project-thread-preview-sync";
import {
  useInterfaceLanguageSync,
  type MobileInterfaceLanguageSyncState,
} from "../../../state/use-interface-language-sync";
import {
  useCallback,
  useEffect,
  useState,
  createContext,
  startTransition,
  use,
  useMemo,
  type ReactNode,
  useLayoutEffect,
} from "react";
import { AccessibilityInfo, AppState, Appearance, Platform, useColorScheme } from "react-native";

import {
  resolveAndroidNavigationStyle,
  type AndroidNavigationStyle,
} from "../../../lib/androidNavigationStyle";

import { useAtomValue } from "@effect/atom-react";
import { Atom, AsyncResult } from "effect/reactivity";

import { ScopedTheme, ScopedVariables, Uniwind } from "uniwind";

import {
  resolveAppearance,
  resolveAppearancePreferences,
  type ResolvedAppearance,
} from "../../../lib/appearancePreferences";
import {
  MOBILE_FONT_FAMILIES,
  MOBILE_MONO_FONT_FAMILIES,
  resolveMobileFontId,
  resolveMobileMonoFontId,
  type MobileFontFamilies,
  type MobileFontId,
  type MobileMonoFontId,
} from "../../../lib/fontFamilies";
import { appAtomRegistry } from "../../../state/atom-registry";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../../state/preferences";
import { useAtomCommand } from "../../../state/use-atom-command";
import type { Preferences } from "../../../persistence/mobile-preferences";
import { applyMobileAppearanceContrast } from "./mobileAppearanceContrast";
import { resolveMobileFontFamilies } from "./mobileFontPreferences";
import {
  isSystemColorsAvailable,
  readSystemColorPalettes,
  type MaterialYouPalettes,
} from "../../../lib/materialYouPalette";
import { materialYouPaletteToMobileThemeVariables } from "../../../lib/materialYouTheme";
import { getMobileThemeRuntimeVariables } from "../../../lib/mobileThemeVariables";
import type { MobileThemeVariables } from "../../../lib/mobileTheme";
import {
  createMobileThemePairPatch,
  createMobileThemeSelectionPatch,
  normalizeMobileThemeMode,
  resolveMobileThemeIds,
  type MobileThemeAppearance,
  type MobileThemeId,
  type MobileThemeIds,
  type MobileThemeMode,
} from "../../../lib/mobileTheme";
import {
  createMobileThemeRuntimeOperations,
  getMobileUniwindThemeName,
  type MobileThemeRuntimeState,
} from "../../../lib/mobileThemeRuntime";

interface AppearancePreferencesContextValue {
  readonly fontFamilies: MobileFontFamilies & ReturnType<typeof resolveMobileFontFamilies>;
  readonly appearance: ResolvedAppearance & {
    readonly projectThreadPreviewCount: ProjectThreadPreviewCount;
  };
  readonly themeId: MobileThemeId;
  readonly themeIds: MobileThemeIds;
  readonly themeMode: MobileThemeMode;
  readonly androidNavigationStyle: AndroidNavigationStyle;
  readonly setAndroidNavigationStyle: (value: AndroidNavigationStyle) => void;
  readonly themeAppearance: MobileThemeAppearance;
  readonly systemColorsAvailable: boolean;
  readonly systemColorsActive: boolean;
  readonly themeVariables: MobileThemeVariables;
  readonly themeVariablesByAppearance: Readonly<
    Record<MobileThemeAppearance, MobileThemeVariables>
  >;
  readonly systemColorPalettes: ReturnType<typeof readSystemColorPalettes>;
  readonly isReady: boolean;
  readonly setThemeIdForAppearance: (
    appearance: MobileThemeAppearance,
    value: MobileThemeId,
  ) => void;
  readonly setThemeIdForBothAppearances: (value: MobileThemeId) => void;
  readonly setThemeMode: (value: MobileThemeMode) => void;
  readonly setBaseFontSize: (value: number) => void;
  readonly fontId: MobileFontId;
  readonly setFontId: (value: MobileFontId) => void;
  readonly monoFontId: MobileMonoFontId;
  readonly monoFontFamily: string;
  readonly setMonoFontId: (value: MobileMonoFontId) => void;
  readonly setTerminalFontSize: (value: number | null) => void;
  readonly setCodeFontSize: (value: number | null) => void;
  readonly setCodeWordBreak: (value: boolean) => void;
  readonly mathRenderingEnabled: boolean;
  readonly setMathRenderingEnabled: (value: boolean) => void;
  readonly setProjectThreadPreviewCount: (value: ProjectThreadPreviewCount) => void;
  readonly chatVisualMode: ChatVisualMode;
  readonly chatPresentation: ReturnType<typeof resolveChatPresentation>;
  readonly presentationMotion: boolean;
  readonly presentationAnimationSpeed: number;
  readonly setPresentationMotion: (value: boolean) => void;
  readonly setChatVisualMode: (value: ChatVisualMode) => void;
  readonly chatVisualModeSyncStatus: {
    readonly isLocalOnly: boolean;
    readonly isSyncing: boolean;
    readonly failedEnvironmentLabels: readonly string[];
    readonly deferredEnvironmentLabels: readonly string[];
    readonly unsupportedEnvironmentLabels: readonly string[];
  };
  readonly projectThreadPreviewSyncStatus: {
    readonly isSyncing: boolean;
    readonly failedEnvironmentLabels: readonly string[];
    readonly deferredEnvironmentLabels: readonly string[];
    readonly unsupportedEnvironmentLabels: readonly string[];
  };
  readonly interfaceLanguage: MobileInterfaceLanguageSyncState;
}

const AppearancePreferencesContext = createContext<AppearancePreferencesContextValue | null>(null);

function storedPreferencesOf<E>(result: AsyncResult.AsyncResult<Preferences, E>) {
  return AsyncResult.isSuccess(result) ? result.value : null;
}

/**
 * Material You palettes follow the system wallpaper, which can change while the
 * app is in the background.
 */
const systemColorPalettesAtom = Atom.make((get): MaterialYouPalettes | null => {
  const initial = readSystemColorPalettes();
  if (!isSystemColorsAvailable) return initial;
  let current = initial;
  const refresh = () => {
    const next = readSystemColorPalettes();
    if (JSON.stringify(current) === JSON.stringify(next)) return;
    current = next;
    get.setSelf(next);
  };
  const subscription = AppState.addEventListener("change", (state) => {
    if (state === "active") refresh();
  });
  const focusSubscription = AppState.addEventListener("focus", refresh);
  get.addFinalizer(() => {
    subscription.remove();
    focusSubscription.remove();
  });
  return initial;
}).pipe(Atom.withLabel("mobile:system-color-palettes"));

function resolveThemeVariablesByAppearance(
  themeIds: MobileThemeIds,
  palettes: MaterialYouPalettes | null,
  contrast: number | undefined,
): Readonly<Record<MobileThemeAppearance, MobileThemeVariables>> {
  const resolve = (appearance: MobileThemeAppearance) => {
    const base = getMobileThemeRuntimeVariables(themeIds[appearance], appearance, Platform.OS);
    const variables =
      themeIds[appearance] === "material-you" && palettes
        ? materialYouPaletteToMobileThemeVariables(palettes[appearance], appearance, base)
        : base;
    return applyMobileAppearanceContrast(variables, contrast, appearance);
  };
  return { light: resolve("light"), dark: resolve("dark") };
}

/** The appearance whose theme is on screen, read from the native scheme. */
export function resolveThemeAppearance(stored: Preferences | null): MobileThemeAppearance {
  const themeMode = normalizeMobileThemeMode(stored?.themeMode);
  if (themeMode !== "system") return themeMode;
  return Appearance.getColorScheme() === "dark" ? "dark" : "light";
}

function runtimeStateFor(stored: Preferences | null): MobileThemeRuntimeState {
  return {
    baseFontSize: resolveAppearancePreferences(stored).baseFontSize,
    fontId: resolveMobileFontId(stored?.fontId),
    monoFontId: resolveMobileMonoFontId(stored?.monoFontId),
    themeMode: normalizeMobileThemeMode(stored?.themeMode),
    themeAppearance: resolveThemeAppearance(stored),
  };
}

const themeRuntimeStateAtom = Atom.make((get) =>
  runtimeStateFor(storedPreferencesOf(get(mobilePreferencesAtom))),
).pipe(
  Atom.withEquality(
    (left: MobileThemeRuntimeState, right: MobileThemeRuntimeState) =>
      left.baseFontSize === right.baseFontSize &&
      left.fontId === right.fontId &&
      left.monoFontId === right.monoFontId &&
      left.themeMode === right.themeMode &&
      left.themeAppearance === right.themeAppearance,
  ),
);

// Native appearance and Uniwind text variables are process-global, so the
// last applied state is too. Setters apply ahead of the preference write so the
// first frame after a change already uses it; the atom subscription then sees
// no difference.
let appliedRuntimeState: MobileThemeRuntimeState | null = null;

function applyThemeRuntime(next: MobileThemeRuntimeState) {
  for (const operation of createMobileThemeRuntimeOperations(appliedRuntimeState, next)) {
    if (operation.kind === "update-text-variables") {
      Uniwind.updateCSSVariables(operation.themeName, operation.variables);
      continue;
    }
    if (operation.kind === "set-appearance-mode") {
      Appearance.setColorScheme(
        operation.themeMode === "system" ? "unspecified" : operation.appearance,
      );
    }
  }
  appliedRuntimeState = next;
}

function currentRuntimeState() {
  return appliedRuntimeState ?? appAtomRegistry.get(themeRuntimeStateAtom);
}

/**
 * App-lifetime: applies theme preferences to the native runtime and holds the
 * system palette listeners. Holding them here instead of `keepAlive` lets the
 * fast-refresh disposer release the replaced module's AppState listeners.
 */
export function installAppearanceRuntime(): () => void {
  const unsubscribeRuntime = appAtomRegistry.subscribe(themeRuntimeStateAtom, applyThemeRuntime, {
    immediate: true,
  });
  const releasePalettes = appAtomRegistry.mount(systemColorPalettesAtom);
  return () => {
    unsubscribeRuntime();
    releasePalettes();
  };
}

export function AppearancePreferencesProvider(props: { readonly children: ReactNode }) {
  const preferencesResult = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const systemColorScheme = useColorScheme() === "dark" ? "dark" : "light";
  const storedPreferences = storedPreferencesOf(preferencesResult);
  const chatVisualModeSync = useChatVisualModeSync();
  const projectThreadPreviewSync = useProjectThreadPreviewSync();
  const synchronizedLanguage = useInterfaceLanguageSync();
  const language = storedPreferences?.language;
  const supportedLanguage = language === "en" || language === "de" || language === "fr";
  const interfaceLanguage =
    language === undefined || language === "system"
      ? synchronizedLanguage
      : {
          ...synchronizedLanguage,
          ...resolveInterfaceLocale(supportedLanguage ? language : "en", []),
        };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Route options and helpers outside React read the language from this module.
  useLayoutEffect(() => setCurrentInterfaceLocale(interfaceLanguage), [interfaceLanguage]);
  const [reducedMotion, setReducedMotion] = useState(true);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keep the native reduced-motion preference in sync while this provider is mounted.
  useEffect(() => {
    let active = true;
    void AccessibilityInfo.isReduceMotionEnabled().then((value) => {
      if (active) setReducedMotion(value);
    });
    const subscription = AccessibilityInfo.addEventListener(
      "reduceMotionChanged",
      setReducedMotion,
    );
    return () => {
      active = false;
      subscription.remove();
    };
  }, []);
  const presentationAnimationSpeed = storedPreferences?.presentationAnimationSpeed ?? 1;
  const presentationMotion = resolveBetterT3FeatureFlag(
    storedPreferences?.betterT3Device ?? DEFAULT_CLEAN_BETTER_T3_SETTINGS_V1,
    "chat.presentationMotion",
  );
  const chatPresentation = useMemo(
    () =>
      resolveChatPresentation({
        mode: chatVisualModeSync.mode,
        presentationMotion,
        // Native markdown has no character-streaming renderer.
        characterStreamingMotion: false,
        reducedMotion,
      }),
    [chatVisualModeSync.mode, presentationMotion, reducedMotion],
  );
  const preferences = useMemo(
    () => resolveAppearancePreferences(storedPreferences),
    [storedPreferences],
  );
  const androidNavigationStyle = resolveAndroidNavigationStyle(
    storedPreferences?.androidNavigationStyle,
  );
  const themeMode = normalizeMobileThemeMode(storedPreferences?.themeMode);
  const themeAppearance = themeMode === "system" ? systemColorScheme : themeMode;
  const resolvedThemeIds = resolveMobileThemeIds(storedPreferences ?? {});
  const themeIds = useMemo<MobileThemeIds>(
    () => ({ light: resolvedThemeIds.light, dark: resolvedThemeIds.dark }),
    [resolvedThemeIds.dark, resolvedThemeIds.light],
  );
  const themeId = themeIds[themeAppearance];
  const systemColorsActive = themeId === "material-you" && isSystemColorsAvailable;
  const systemColorPalettes = useAtomValue(systemColorPalettesAtom);
  const themeVariablesByAppearance = resolveThemeVariablesByAppearance(
    themeIds,
    systemColorPalettes,
    storedPreferences?.appearanceContrast,
  );
  const fontId = resolveMobileFontId(storedPreferences?.fontId);
  const monoFontId = resolveMobileMonoFontId(storedPreferences?.monoFontId);
  const fontFamilies = useMemo(() => {
    const legacy = resolveMobileFontFamilies(storedPreferences, Platform.OS);
    const standard = MOBILE_FONT_FAMILIES[fontId];
    const sans = storedPreferences?.fontFamilySans ? legacy.sans : standard.regular;
    const mono = MOBILE_MONO_FONT_FAMILIES[monoFontId];
    return {
      regular: sans,
      sans,
      medium: storedPreferences?.fontFamilySans ? legacy.medium : standard.medium,
      bold: storedPreferences?.fontFamilySans ? legacy.bold : standard.bold,
      composer: storedPreferences?.fontFamilyComposer ? legacy.composer : sans,
      code: storedPreferences?.fontFamilyCode ? legacy.code : mono,
      terminal: storedPreferences?.fontFamilyTerminal ? legacy.terminal : mono,
    };
  }, [fontId, monoFontId, storedPreferences]);
  const fontVariables = useMemo(
    () => ({
      "--font-sans": fontFamilies.sans,
      "--font-medium": fontFamilies.medium,
      "--font-bold": fontFamilies.bold,
      "--font-mono": fontFamilies.code,
    }),
    [fontFamilies],
  );
  const themeVariables = themeVariablesByAppearance[themeAppearance];
  const activeThemeName = getMobileUniwindThemeName(themeId, themeAppearance);
  const { baseFontSize, codeFontSize, codeWordBreak, terminalFontSize } = preferences;
  const appearance = useMemo(
    () => resolveAppearance({ baseFontSize, codeFontSize, codeWordBreak, terminalFontSize }),
    [baseFontSize, codeFontSize, codeWordBreak, terminalFontSize],
  );
  const isReady = AsyncResult.isSuccess(preferencesResult);
  const updatePreferences = (patch: Partial<Preferences>) => {
    startTransition(() => {
      void savePreferences(patch);
    });
  };

  const updateThemePreferences = (patch: Partial<Preferences>) => {
    void savePreferences(patch);
  };

  const setThemeIdForAppearance = (appearance: MobileThemeAppearance, value: MobileThemeId) => {
    // Read at call time: a second pick before the next render must build on
    // the first one's optimistic write.
    const selected = resolveMobileThemeIds(
      storedPreferencesOf(appAtomRegistry.get(mobilePreferencesAtom)) ?? {},
    );
    updateThemePreferences(
      createMobileThemeSelectionPatch(selected, themeAppearance, appearance, value),
    );
  };

  const setThemeIdForBothAppearances = (value: MobileThemeId) => {
    updateThemePreferences(createMobileThemePairPatch(value));
  };

  const setThemeMode = (value: MobileThemeMode) => {
    const current = currentRuntimeState();

    // Clear forced appearance before publishing System so useColorScheme batches the system palette into the preference commit.
    if (value === "system") {
      Appearance.setColorScheme("unspecified");
    }
    const nextAppearance =
      value === "system" ? (Appearance.getColorScheme() === "dark" ? "dark" : "light") : value;
    const next = {
      ...current,
      themeAppearance: nextAppearance,
      themeMode: value,
    };

    if (value === "system") {
      appliedRuntimeState = next;
    } else {
      applyThemeRuntime(next);
    }
    updateThemePreferences({ themeMode: value });
  };

  const setAndroidNavigationStyle = (value: AndroidNavigationStyle) =>
    updatePreferences({ androidNavigationStyle: value });

  const setBaseFontSize = (value: number) => {
    applyThemeRuntime({ ...currentRuntimeState(), baseFontSize: value });
    updatePreferences({ baseFontSize: value });
  };

  const setFontId = (value: MobileFontId) => {
    applyThemeRuntime({ ...currentRuntimeState(), fontId: value });
    updatePreferences({ fontId: value, fontFamilySans: "" });
  };

  const setMonoFontId = (value: MobileMonoFontId) => {
    applyThemeRuntime({ ...currentRuntimeState(), monoFontId: value });
    updatePreferences({ monoFontId: value, fontFamilyCode: "", fontFamilyTerminal: "" });
  };

  const setTerminalFontSize = (value: number | null) => {
    updatePreferences({ terminalFontSize: value });
  };

  const setCodeFontSize = (value: number | null) => {
    updatePreferences({ codeFontSize: value });
  };

  const setCodeWordBreak = (value: boolean) => {
    updatePreferences({ codeWordBreak: value });
  };

  const mathRenderingEnabled = storedPreferences?.mathRenderingEnabled === true;
  const setMathRenderingEnabled = (value: boolean) =>
    updatePreferences({ mathRenderingEnabled: value });

  const setPresentationMotion = useCallback(
    (value: boolean) => {
      void savePreferences({
        transform: (current) => ({
          betterT3Device: {
            ...(current.betterT3Device ?? DEFAULT_CLEAN_BETTER_T3_SETTINGS_V1),
            flags: { ...current.betterT3Device?.flags, "chat.presentationMotion": value },
          },
        }),
      });
    },
    [savePreferences],
  );

  const value = useMemo(
    (): AppearancePreferencesContextValue => ({
      fontFamilies,
      appearance: { ...appearance, projectThreadPreviewCount: projectThreadPreviewSync.count },
      themeId,
      themeIds,
      themeMode,
      androidNavigationStyle,
      setAndroidNavigationStyle,
      themeAppearance,
      systemColorsAvailable: isSystemColorsAvailable,
      systemColorsActive,
      themeVariables,
      themeVariablesByAppearance,
      systemColorPalettes,
      isReady,
      setThemeIdForAppearance,
      setThemeIdForBothAppearances,
      setThemeMode,
      setBaseFontSize,
      fontId,
      setFontId,
      monoFontId,
      monoFontFamily: fontFamilies.code,
      setMonoFontId,
      setTerminalFontSize,
      setCodeFontSize,
      setCodeWordBreak,
      chatVisualMode: chatVisualModeSync.mode,
      chatPresentation,
      presentationMotion,
      presentationAnimationSpeed,
      setPresentationMotion,
      setChatVisualMode: chatVisualModeSync.setMode,
      chatVisualModeSyncStatus: {
        isLocalOnly: chatVisualModeSync.isLocalOnly,
        isSyncing: chatVisualModeSync.isSyncing,
        failedEnvironmentLabels: chatVisualModeSync.failedEnvironmentLabels,
        deferredEnvironmentLabels: chatVisualModeSync.deferredEnvironmentLabels,
        unsupportedEnvironmentLabels: chatVisualModeSync.unsupportedEnvironmentLabels,
      },
      setProjectThreadPreviewCount: projectThreadPreviewSync.setCount,
      projectThreadPreviewSyncStatus: {
        isSyncing: projectThreadPreviewSync.isSyncing,
        failedEnvironmentLabels: projectThreadPreviewSync.failedEnvironmentLabels,
        deferredEnvironmentLabels: projectThreadPreviewSync.deferredEnvironmentLabels,
        unsupportedEnvironmentLabels: projectThreadPreviewSync.unsupportedEnvironmentLabels,
      },
      interfaceLanguage,
      mathRenderingEnabled,
      setMathRenderingEnabled,
    }),
    [
      fontFamilies,
      chatVisualModeSync,
      chatPresentation,
      presentationMotion,
      presentationAnimationSpeed,
      setPresentationMotion,
      projectThreadPreviewSync,
      interfaceLanguage,
      appearance,
      themeId,
      themeIds,
      themeMode,
      androidNavigationStyle,
      setAndroidNavigationStyle,
      themeAppearance,
      systemColorsActive,
      themeVariables,
      themeVariablesByAppearance,
      systemColorPalettes,
      isReady,
      setThemeIdForAppearance,
      setThemeIdForBothAppearances,
      setThemeMode,
      setBaseFontSize,
      fontId,
      setFontId,
      monoFontId,
      setMonoFontId,
      setTerminalFontSize,
      setCodeFontSize,
      setCodeWordBreak,
      mathRenderingEnabled,
      setMathRenderingEnabled,
    ],
  );

  return (
    <AppearancePreferencesContext.Provider value={value}>
      <ScopedTheme theme={activeThemeName}>
        <ScopedVariables variables={{ ...themeVariables, ...fontVariables }}>
          {props.children}
        </ScopedVariables>
      </ScopedTheme>
    </AppearancePreferencesContext.Provider>
  );
}

export function useAppearancePreferences(): AppearancePreferencesContextValue {
  const context = use(AppearancePreferencesContext);
  if (!context) {
    throw new Error("useAppearancePreferences must be used within AppearancePreferencesProvider");
  }
  return context;
}

export function useAndroidFloatingTabs() {
  const { androidNavigationStyle } = useAppearancePreferences();
  return Platform.OS === "android" && androidNavigationStyle === "one-ui";
}
