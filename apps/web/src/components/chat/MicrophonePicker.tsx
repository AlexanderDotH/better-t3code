import { T, msg, useGT } from "gt-react";
import { MicIcon, RefreshCwIcon } from "lucide-react";
import { builtInMicrophone } from "../../lib/voiceMicrophone";
import { Button } from "../ui/button";
import { m } from "../../betterT3/messages";
import { useStableCallback } from "~/hooks/useStableCallback";
import {
  listBrowserMicrophones,
  updateMicrophoneOrder,
  type BrowserMicrophone,
} from "../../speech/browserMicrophones";
import { useEffect, useId, useRef, useState } from "react";

import { useClientSettings } from "../../hooks/useSettings";
import {
  isSystemDefaultDeviceId,
  assemblyAiMicrophoneOrder,
  microphoneOrder,
  preferMicrophone,
  rememberMicrophones,
  preferredMicrophone,
} from "../../speech/microphoneOrder";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";

export function MicrophonePicker(props: { active?: boolean; assemblyAi?: boolean }) {
  return useMicrophonePicker(props).picker;
}

export function useMicrophonePicker({
  active = true,
  assemblyAi = false,
  manageOrder = false,
}: {
  active?: boolean;
  assemblyAi?: boolean;
  manageOrder?: boolean;
}) {
  const gt = useGT();
  const manageAccess = assemblyAi || manageOrder;
  const id = useId();
  const order = useClientSettings(assemblyAi ? assemblyAiMicrophoneOrder : microphoneOrder);
  const [microphones, setMicrophones] = useState<BrowserMicrophone[]>([]);
  const automatic = order === undefined ? builtInMicrophone(microphones) : undefined;
  const selectedEntry = order
    ? preferredMicrophone(order, microphones)
    : automatic
      ? { kind: "device" as const, ...automatic }
      : { kind: "default" as const };
  const selectedMicrophone = selectedEntry.kind === "device" ? selectedEntry.deviceId : "";
  const desktop =
    window.desktopBridge?.getClientPlatform?.() === "darwin" ? window.desktopBridge : undefined;
  const [access, setAccess] = useState<"unknown" | "ask" | "granted" | "blocked">("unknown");
  const [requesting, setRequesting] = useState(false);
  const [listing, setListing] = useState(false);
  const [microphoneError, setMicrophoneError] = useState<string | null>(null);
  const microphoneRefreshId = useRef(0);
  const loadingMicrophones = requesting || listing;
  const refreshMicrophones = useStableCallback(async (stream?: MediaStream) => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    const requestId = ++microphoneRefreshId.current;
    setListing(true);
    const devices = await listBrowserMicrophones().catch(() => null);
    const inputs = devices?.filter((entry) => !isSystemDefaultDeviceId(entry.deviceId)) ?? [];
    const hidden = devices?.every((device) => !device.deviceId) ?? true;
    const granted =
      stream !== undefined ||
      !hidden ||
      (manageAccess && (await desktop?.checkSystemPermission?.("microphone").catch(() => false)));
    if (requestId !== microphoneRefreshId.current) return;

    if (stream && !inputs.length) {
      // Some engines expose only the active track, even while the permission stream is open.
      const track = stream.getAudioTracks?.()[0];
      const deviceId = track?.getSettings().deviceId;
      if (track && deviceId && !isSystemDefaultDeviceId(deviceId)) {
        inputs.push({ deviceId, label: track.label || gt`Microphone` });
      }
    }
    setAccess((current) => (granted ? "granted" : current === "blocked" ? current : "ask"));
    if (devices === null && !inputs.length) {
      setMicrophoneError(m(msg("Couldn’t list microphones. The system default still works.")));
    } else {
      setMicrophones(inputs);
      if (manageOrder) updateMicrophoneOrder((order) => rememberMicrophones(order, inputs));
      setMicrophoneError(null);
    }
    setListing(false);
  });
  const allowAccess = async () => {
    setRequesting(true);
    setMicrophoneError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      await refreshMicrophones(stream).finally(() => {
        stream.getTracks().forEach((track) => track.stop());
      });
    } catch (error) {
      const denied =
        error instanceof DOMException &&
        (error.name === "NotAllowedError" || error.name === "SecurityError");
      if (denied && desktop) {
        setAccess("blocked");
      } else {
        setMicrophoneError(
          denied
            ? gt`Microphone access is required for voice input. Allow access in your browser or system settings and try again.`
            : error instanceof DOMException && error.name === "NotFoundError"
              ? gt`No microphone found.`
              : gt`Could not access the microphone.`,
        );
      }
    }
    setRequesting(false);
  };
  const openSettings = async () => {
    const opened = await desktop?.openSystemSettings?.("microphone").catch(() => false);
    if (!opened) setMicrophoneError(gt`Unable to open System Settings.`);
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- refresh after device changes and on returning from privacy settings
  useEffect(() => {
    if (!active) return;
    const refresh = () => void refreshMicrophones();
    refresh();
    const mediaDevices = navigator.mediaDevices;
    mediaDevices?.addEventListener?.("devicechange", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      microphoneRefreshId.current++;
      mediaDevices?.removeEventListener?.("devicechange", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [active, refreshMicrophones]);
  const selectedDevice = selectedMicrophone
    ? microphones.find((device) => device.deviceId === selectedMicrophone)
    : undefined;
  const selectedMicrophoneLabel =
    selectedEntry.kind === "device" && selectedMicrophone
      ? selectedDevice?.label || selectedEntry.label || gt`Saved microphone`
      : gt`System default`;
  const picker = (
    <section className="space-y-2 text-sm">
      <label className="sr-only" htmlFor={id}>
        <T>Microphone</T>
      </label>
      <div className="flex items-center gap-2">
        <Select
          value={selectedMicrophone ? `device:${selectedMicrophone}` : "system-default"}
          disabled={loadingMicrophones}
          onValueChange={(value) => {
            if (!value) return;
            const deviceId = value.slice("device:".length);
            const label = microphones.find((device) => device.deviceId === deviceId)?.label ?? "";
            updateMicrophoneOrder((order) =>
              preferMicrophone(
                order,
                value === "system-default" || isSystemDefaultDeviceId(deviceId)
                  ? { kind: "default" }
                  : { kind: "device", deviceId, label },
              ),
            );
          }}
        >
          <SelectTrigger id={id} size="sm" aria-label={gt`Microphone`} className="min-w-0 flex-1">
            <MicIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
            <SelectValue>
              <span className="block truncate">{selectedMicrophoneLabel}</span>
            </SelectValue>
          </SelectTrigger>
          <SelectPopup align="end" alignItemWithTrigger={false}>
            <SelectItem value="system-default">
              <T>System default</T>
            </SelectItem>
            {selectedMicrophone && !selectedDevice ? (
              <SelectItem value={`device:${selectedMicrophone}`}>
                {selectedMicrophoneLabel}
              </SelectItem>
            ) : null}
            {microphones.map((device) => (
              <SelectItem key={device.deviceId} value={`device:${device.deviceId}`}>
                {device.label}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          disabled={loadingMicrophones}
          aria-label={gt`Refresh microphones`}
          onClick={() => void refreshMicrophones()}
        >
          <RefreshCwIcon className="size-3.5" />
        </Button>
      </div>
      {manageAccess && access === "blocked" ? (
        <>
          <p role="alert" className="text-xs text-muted-foreground">
            <T>Enable microphone access for this app in System Settings, then reopen the app.</T>
          </p>
          <Button type="button" size="xs" variant="outline" onClick={() => void openSettings()}>
            <T>Open microphone settings</T>
          </Button>
        </>
      ) : assemblyAi && (access === "ask" || requesting) ? (
        <Button
          type="button"
          size="xs"
          variant="outline"
          disabled={loadingMicrophones}
          onClick={() => void allowAccess()}
        >
          {requesting ? gt`Opening microphone…` : <T>Allow microphone access</T>}
        </Button>
      ) : null}
      {manageAccess && access === "granted" && !microphones.length && !requesting ? (
        <>
          <p role="status" className="text-xs text-muted-foreground">
            <T>Microphone access granted. Only the system default is available.</T>
          </p>
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={loadingMicrophones}
            onClick={() => void allowAccess()}
          >
            <T>Detect microphones</T>
          </Button>
        </>
      ) : null}
      {microphoneError ? (
        <p role="alert" className="text-xs text-muted-foreground">
          {microphoneError}
        </p>
      ) : null}
    </section>
  );
  return { picker, microphones, selectedMicrophone, refreshMicrophones };
}
