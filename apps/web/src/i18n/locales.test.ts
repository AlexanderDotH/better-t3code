import { describe, expect, it } from "vite-plus/test";

import { resolveWebLanguagePreference, resolveWebLocaleSelection } from "./locales";

describe("resolveWebLocaleSelection", () => {
  it.each([
    ["system", ["zh-TW", "en-GB"], "en", undefined],
    ["de", ["en-US"], "de", "de"],
  ] as const)("%s with browser languages %j", (language, browserLocales, catalog, formatting) => {
    expect(resolveWebLocaleSelection(language, browserLocales)).toEqual({
      catalogLocale: catalog,
      formattingLocale: formatting,
    });
  });

  it("uses a saved Better T3 language until an explicit upstream preference overrides it", () => {
    const legacy = {
      interfaceLocaleLocalRecordV1: { version: 1, preference: "de", updatedAt: 1, updateId: "a" },
      interfaceLanguageLocalRecord: null,
    } as const;
    expect(resolveWebLanguagePreference({ language: "system", ...legacy })).toBe("de");
    expect(resolveWebLanguagePreference({ language: "en", ...legacy })).toBe("de");
    expect(resolveWebLanguagePreference({ language: "ja", ...legacy })).toBe("ja");
    expect(
      resolveWebLanguagePreference({
        language: "system",
        interfaceLocaleLocalRecordV1: null,
        interfaceLanguageLocalRecord: null,
      }),
    ).toBe("system");
  });

  it("system follows the desktop OS languages over the pinned browser list", () => {
    const pinned = ["en-US", "fr-FR", "fr"];
    expect(resolveWebLocaleSelection("system", pinned, ["fr-FR", "fr"])).toEqual({
      catalogLocale: "fr",
      formattingLocale: undefined,
    });
    expect(resolveWebLocaleSelection("system", pinned, [])).toEqual({
      catalogLocale: "en",
      formattingLocale: undefined,
    });
    expect(resolveWebLocaleSelection("de", pinned, ["fr-FR"])).toEqual({
      catalogLocale: "de",
      formattingLocale: "de",
    });
  });
});
