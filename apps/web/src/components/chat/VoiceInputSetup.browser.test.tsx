import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { __setClientSettingsForTests, getClientSettings } from "../../hooks/useSettings";
import { act, render, stubGlobal } from "../../../test/render";
import { MicrophonePicker } from "./MicrophonePicker";
import { VoiceInputSetup } from "./VoiceInputSetup";

function wizard(open: boolean) {
  return (
    <VoiceInputSetup
      open={open}
      step={1}
      environmentId={null}
      status={null}
      model={null}
      language={null}
      downloading={false}
      error={null}
      onOpenChange={() => {}}
      onRetryCatalog={null}
      onDownload={() => {}}
      onCancelDownload={() => {}}
      onStartRecording={() => {}}
    />
  );
}

it.each([
  {
    name: "a saved microphone",
    settings: {
      voiceMicrophone: "",
      voiceMicrophones: [
        { kind: "device" as const, deviceId: "usb-mic-1", label: "USB Mic" },
        { kind: "default" as const },
      ],
    },
    pendingLabel: "USB Mic",
  },
] as const)(
  "keeps $name selectable before device ids are known",
  async ({ settings, pendingLabel }) => {
    const previous = getClientSettings();
    using cleanup = new DisposableStack();
    cleanup.defer(() => __setClientSettingsForTests(previous));
    __setClientSettingsForTests({ ...previous, ...settings });

    const pending = Promise.withResolvers<MediaDeviceInfo[]>();
    const mediaDevices = navigator.mediaDevices;
    using enumeration = vi
      .spyOn(mediaDevices, "enumerateDevices")
      .mockReturnValueOnce(pending.promise);

    await using _screen = await render(wizard(true));
    const picker = page.getByRole("combobox", { name: "Microphone", exact: true });
    const unplugged = page.getByText("That microphone is unplugged. Pick another one.");

    await expect.element(picker).toBeDisabled();
    await expect.element(picker).toHaveTextContent(pendingLabel);
    await expect.element(unplugged).not.toBeInTheDocument();

    await act(async () => {
      pending.resolve([
        { deviceId: "", label: "", groupId: "", kind: "audioinput" } as MediaDeviceInfo,
      ]);
    });
    await expect.element(picker).toBeEnabled();
    await expect.element(picker).toHaveTextContent(pendingLabel);
    await expect.element(unplugged).not.toBeInTheDocument();

    await picker.click();
    const savedOption = page.getByRole("option", { name: pendingLabel, exact: true });
    await expect.element(savedOption).toBeVisible();
    await expect.element(savedOption).toHaveAttribute("aria-selected", "true");
    await savedOption.click();
    await expect.element(savedOption).not.toBeInTheDocument();
    await expect.element(picker).toHaveTextContent(pendingLabel);

    enumeration.mockResolvedValueOnce([
      {
        deviceId: "usb-mic-1",
        label: "USB Mic (Live)",
        groupId: "usb",
        kind: "audioinput",
      } as MediaDeviceInfo,
    ]);
    await act(async () => {
      mediaDevices.dispatchEvent(new Event("devicechange"));
    });
    await expect.element(picker).toHaveTextContent("USB Mic (Live)");
    await expect.element(unplugged).not.toBeInTheDocument();

    enumeration.mockResolvedValueOnce([
      {
        deviceId: "built-in",
        label: "Built-in Mic",
        groupId: "built-in",
        kind: "audioinput",
      } as MediaDeviceInfo,
    ]);
    await act(async () => {
      mediaDevices.dispatchEvent(new Event("devicechange"));
    });
    await expect.element(picker).toHaveTextContent("System default");
    await expect.element(unplugged).not.toBeInTheDocument();
  },
);

it("shares the Better T3 microphone preference with setup and supports system default", async () => {
  const previous = getClientSettings();
  using cleanup = new DisposableStack();
  cleanup.defer(() => __setClientSettingsForTests(previous));
  __setClientSettingsForTests({ ...previous, voiceMicrophone: "", voiceMicrophones: [] });
  using _inputs = vi.spyOn(navigator.mediaDevices, "enumerateDevices").mockResolvedValue(
    [
      ["default", "Default MacBook"],
      ["mac", "MacBook Microphone"],
      ["usb", "USB microphone"],
    ].map(([deviceId, label]) => ({ deviceId, label, kind: "audioinput" }) as MediaDeviceInfo),
  );
  await using screen = await render(<MicrophonePicker assemblyAi />);
  const picker = page.getByRole("combobox", { name: "Microphone" });
  await expect.element(picker).toHaveTextContent("MacBook Microphone");
  await picker.click();
  await page.getByRole("option", { name: "USB microphone" }).click();
  expect(getClientSettings().voiceMicrophones[0]).toMatchObject({
    kind: "device",
    deviceId: "usb",
  });
  await screen.rerender(wizard(true));
  await expect.element(picker).toHaveTextContent("USB microphone");
  await picker.click();
  await page.getByRole("option", { name: "System default" }).click();
  expect(getClientSettings().voiceMicrophones[0]).toEqual({ kind: "default" });
});

it("only opens a permission stream on request and releases it after discovering inputs", async () => {
  const stop = vi.fn();
  const media = navigator.mediaDevices;
  using capture = vi.spyOn(media, "getUserMedia").mockResolvedValue({
    getTracks: () => [{ stop }],
  } as unknown as MediaStream);
  using _list = vi
    .spyOn(media, "enumerateDevices")
    .mockResolvedValueOnce([{ kind: "audioinput", deviceId: "", label: "" } as MediaDeviceInfo])
    .mockResolvedValue([
      { kind: "audioinput", deviceId: "studio", label: "Studio" } as MediaDeviceInfo,
    ]);
  await using screen = await render(<MicrophonePicker assemblyAi />);
  const allow = screen.getByRole("button", { name: "Allow microphone access" });
  await expect.element(allow).toBeVisible();
  expect(capture).not.toHaveBeenCalled();
  await allow.click();
  await expect.element(allow).not.toBeInTheDocument();
  expect(stop).toHaveBeenCalledOnce();
  await screen.getByRole("combobox", { name: "Microphone" }).click();
  await expect.element(page.getByRole("option", { name: "Studio" })).toBeVisible();
});

it("recognizes an existing macOS grant even if the browser hides device IDs", async () => {
  using _bridge = stubGlobal("desktopBridge", {
    getClientPlatform: () => "darwin",
    checkSystemPermission: async (pane: string) => pane === "microphone",
  });
  const stop = vi.fn();
  const track = { label: "Desk mic", getSettings: () => ({ deviceId: "desk" }), stop };
  using _list = vi.spyOn(navigator.mediaDevices, "enumerateDevices").mockResolvedValue([]);
  using capture = vi.spyOn(navigator.mediaDevices, "getUserMedia").mockResolvedValue({
    getAudioTracks: () => [track],
    getTracks: () => [track],
  } as unknown as MediaStream);
  await using screen = await render(<MicrophonePicker assemblyAi />);
  const detect = screen.getByRole("button", { name: "Detect microphones" });
  await expect.element(detect).toBeVisible();
  expect(screen.getByText("Allow microphone access").query()).toBeNull();
  expect(capture).not.toHaveBeenCalled();
  await detect.click();
  expect(stop).toHaveBeenCalledOnce();
  await screen.getByRole("combobox", { name: "Microphone" }).click();
  await expect.element(page.getByRole("option", { name: "Desk mic" })).toBeVisible();
});

it("opens macOS microphone settings after denial and refreshes on return", async () => {
  const openSystemSettings = vi.fn(async () => true);
  using _bridge = stubGlobal("desktopBridge", {
    getClientPlatform: () => "darwin",
    checkSystemPermission: async () => false,
    openSystemSettings,
  });
  using enumeration = vi.spyOn(navigator.mediaDevices, "enumerateDevices").mockResolvedValue([]);
  using capture = vi
    .spyOn(navigator.mediaDevices, "getUserMedia")
    .mockRejectedValue(new DOMException("Denied", "NotAllowedError"));
  await using screen = await render(<MicrophonePicker assemblyAi />);
  await screen.getByRole("button", { name: "Allow microphone access" }).click();
  await screen.getByRole("button", { name: "Open microphone settings" }).click();
  expect(openSystemSettings).toHaveBeenCalledWith("microphone");
  enumeration.mockResolvedValue([
    { kind: "audioinput", deviceId: "studio", label: "Studio" } as MediaDeviceInfo,
  ]);
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
  });
  await expect
    .element(screen.getByRole("button", { name: "Open microphone settings" }))
    .not.toBeInTheDocument();
  expect(capture).toHaveBeenCalledOnce();
});
