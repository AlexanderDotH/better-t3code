import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { DesktopPreviewAnnotationTheme } from "../ipc.ts";

type InterfaceLanguage = NonNullable<DesktopPreviewAnnotationTheme["interfaceLanguage"]>;
type ThemeColors = Omit<DesktopPreviewAnnotationTheme, "interfaceLanguage">;

/** Decoding fills in English, so a shell that receives a theme always has a language. */
export type BetterT3PreviewAnnotationThemeSchema = Schema.Codec<
  ThemeColors & { interfaceLanguage: InterfaceLanguage },
  ThemeColors & { interfaceLanguage?: InterfaceLanguage | undefined }
>;

export const BetterT3PreviewAnnotationThemeFields = {
  interfaceLanguage: Schema.Literals(["en", "de", "fr"]).pipe(
    Schema.withDecodingDefault(Effect.succeed("en" as const)),
  ),
};

export interface BetterT3DesktopBridge {
  /** Optional while older desktop shells can host a newer web client. Null restores unchanged bounds. */
  setRightPanelWindowExpansion?: (request: {
    panelWidth: number | null;
    direction: "left" | "right";
  }) => Promise<boolean>;
}
