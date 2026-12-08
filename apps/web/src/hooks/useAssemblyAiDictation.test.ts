import { describe, expect, it } from "vite-plus/test";

import { renderAssemblyAiDictationDraft } from "@t3tools/client-runtime/assembly-ai";

import { resolveComposerDictationTranscript } from "../lib/composerDictation";
import { shouldCancelAssemblyAiDictation } from "./useAssemblyAiDictation";

describe("renderAssemblyAiDictationDraft", () => {
  it("preserves the original draft byte-for-byte and adds exactly one separator when needed", () => {
    expect(renderAssemblyAiDictationDraft("existing", "spoken words")).toBe(
      "existing spoken words",
    );
    expect(renderAssemblyAiDictationDraft("existing\n", "spoken words")).toBe(
      "existing\nspoken words",
    );
    expect(renderAssemblyAiDictationDraft("  existing  ", "spoken words")).toBe(
      "  existing  spoken words",
    );
    expect(renderAssemblyAiDictationDraft("existing", "")).toBe("existing");
  });
});

describe("resolveComposerDictationTranscript", () => {
  it("returns the transformed final transcript", async () => {
    await expect(
      resolveComposerDictationTranscript("gesprochene worte", async (transcript) =>
        transcript.toUpperCase(),
      ),
    ).resolves.toEqual({ text: "GESPROCHENE WORTE", error: null });
  });

  it("keeps the native transcript when transformation fails", async () => {
    const error = new Error("translation unavailable");

    await expect(
      resolveComposerDictationTranscript("native words", async () => Promise.reject(error)),
    ).resolves.toEqual({ text: "native words", error });
  });
});

describe("shouldCancelAssemblyAiDictation", () => {
  it("cancels an active client session as soon as the feature becomes unavailable", () => {
    expect(shouldCancelAssemblyAiDictation(false, "recording")).toBe(true);
    expect(shouldCancelAssemblyAiDictation(false, "starting")).toBe(true);
    expect(shouldCancelAssemblyAiDictation(false, "idle")).toBe(false);
    expect(shouldCancelAssemblyAiDictation(true, "recording")).toBe(false);
  });
});
