import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  ClipboardApiUnavailableError,
  namedClipboardTarget,
  writeTextToClipboard,
} from "../../hooks/useCopyToClipboard";

function fallbackClipboard(allowCopy: boolean) {
  const textarea = {
    value: "",
    style: {},
    setAttribute: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    focus: vi.fn(),
    select: vi.fn(),
    setSelectionRange: vi.fn(),
    remove: vi.fn(),
  };
  const previousFocus = { focus: vi.fn() };
  const execCommand = vi.fn(() => allowCopy);
  vi.stubGlobal("window", {});
  vi.stubGlobal("navigator", { clipboard: undefined });
  vi.stubGlobal("document", {
    execCommand,
    activeElement: previousFocus,
    createElement: () => textarea,
    body: { appendChild: vi.fn() },
  });
  return { textarea, previousFocus, execCommand };
}

describe("writeTextToClipboard", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("copies through execCommand when the async clipboard is unavailable and restores focus", async () => {
    const clipboard = fallbackClipboard(true);
    const text = "| Name |\n| --- |\n| Ada |";
    await expect(writeTextToClipboard(text, namedClipboardTarget("table"))).resolves.toBe(true);
    expect(clipboard.execCommand).toHaveBeenCalledExactlyOnceWith("copy");
    expect(clipboard.textarea.value).toBe(text);
    expect(clipboard.textarea.setSelectionRange).toHaveBeenCalledExactlyOnceWith(0, text.length);
    expect(clipboard.textarea.remove).toHaveBeenCalledOnce();
    expect(clipboard.previousFocus.focus).toHaveBeenCalledOnce();
  });

  it("reports a rejected fallback instead of claiming the text was copied", async () => {
    const clipboard = fallbackClipboard(false);
    await expect(writeTextToClipboard("message")).rejects.toBeInstanceOf(
      ClipboardApiUnavailableError,
    );
    expect(clipboard.textarea.remove).toHaveBeenCalledOnce();
    expect(clipboard.previousFocus.focus).toHaveBeenCalledOnce();
  });

  it("keeps a denied async write observable and allows the same text to be retried", async () => {
    const clipboard = fallbackClipboard(true);
    const denied = new DOMException("Clipboard access denied", "NotAllowedError");
    const writeText = vi.fn().mockRejectedValueOnce(denied).mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    await expect(writeTextToClipboard("same text")).rejects.toMatchObject({
      _tag: "ClipboardWriteError",
      target: "text",
      cause: denied,
    });
    await expect(writeTextToClipboard("same text")).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledTimes(2);
    expect(writeText).toHaveBeenLastCalledWith("same text");
    expect(clipboard.execCommand).not.toHaveBeenCalled();
  });
});
