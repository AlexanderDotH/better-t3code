import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { act, fakeTimers, render } from "../../../test/render";
import { ANCHORED_COPY_TOAST_TIMEOUT_MS } from "../ui/anchoredCopyToast";
import { AnchoredToastProvider } from "../ui/toast";
import { MessageCopyButton } from "./MessageCopyButton";

it("explains a denied clipboard write and lets the same message be copied again", async () => {
  await using screen = await render(
    <AnchoredToastProvider timeout={0} suppressErrorsAndWarnings={false}>
      <MessageCopyButton text="A message to copy" />
    </AnchoredToastProvider>,
  );
  using write = vi
    .spyOn(navigator.clipboard, "writeText")
    .mockRejectedValueOnce(new DOMException("Clipboard access denied", "NotAllowedError"))
    .mockResolvedValue(undefined);
  using _console = vi.spyOn(console, "error").mockImplementation(() => undefined);

  const copy = screen.getByRole("button", { name: "Copy message" });
  await copy.click();

  await expect.element(page.getByText("Failed to copy text to the clipboard.")).toBeVisible();
  await expect.element(copy).toBeEnabled();
  expect(write).toHaveBeenCalledExactlyOnceWith("A message to copy");
  await page.getByRole("button", { name: "Dismiss notification" }).click();
  using _timers = fakeTimers();
  await copy.click();

  const copied = screen.getByRole("button", { name: "Copied" });
  await expect.element(copied).toBeDisabled();
  expect(write).toHaveBeenCalledTimes(2);
  expect(write).toHaveBeenLastCalledWith("A message to copy");
  await act(() => vi.advanceTimersByTime(ANCHORED_COPY_TOAST_TIMEOUT_MS));
  await expect.element(copy).toBeEnabled();
});
