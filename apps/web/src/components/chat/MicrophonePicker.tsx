import { T, msg, useGT } from "gt-react";
import { MicIcon, RefreshCwIcon } from "lucide-react";
import { builtInMicrophone } from "../../lib/voiceMicrophone";
import { Button } from "../ui/button";
import { m } from "~/i18n/messages";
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
  preferredMicrophone,
} from "../../speech/microphoneOrder";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";

export function MicrophonePicker({
  active = true,
  assemblyAi = false,
}: {
  active?: boolean;
  assemblyAi?: boolean;
}) {
  const gt = useGT();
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
  const [permissionNeeded, setPermissionNeeded] = useState(false);
  const [loadingMicrophones, setLoadingMicrophones] = useState(false);
  const [microphoneError, setMicrophoneError] = useState<string | null>(null);
  const microphoneRefreshId = useRef(0);
  const refreshMicrophones = useStableCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    const requestId = ++microphoneRefreshId.current;
    setLoadingMicrophones(true);
    const devices = await listBrowserMicrophones().catch(() => null);
    if (requestId !== microphoneRefreshId.current) return;

    if (devices === null) {
      setMicrophoneError(m(msg("Couldn’t list microphones. The system default still works.")));
    } else {
      setPermissionNeeded(devices.every((device) => !device.deviceId));
      setMicrophones(devices.filter((entry) => !isSystemDefaultDeviceId(entry.deviceId)));
      setMicrophoneError(null);
    }
    setLoadingMicrophones(false);
  });
  const allowAccess = async () => {
    setLoadingMicrophones(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      await refreshMicrophones().finally(() => {
        stream.getTracks().forEach((track) => track.stop());
      });
    } catch {
      setMicrophoneError(
        gt`Microphone access is required for voice input. Allow access in your browser or system settings and try again.`,
      );
      setLoadingMicrophones(false);
    }
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listen only while the microphone picker is visible
  useEffect(() => {
    if (!active) return;
    queueMicrotask(() => void refreshMicrophones());
    const mediaDevices = navigator.mediaDevices;
    mediaDevices?.addEventListener?.("devicechange", refreshMicrophones);
    return () => {
      microphoneRefreshId.current++;
      mediaDevices?.removeEventListener?.("devicechange", refreshMicrophones);
    };
  }, [active, refreshMicrophones]);
  const selectedDevice = selectedMicrophone
    ? microphones.find((device) => device.deviceId === selectedMicrophone)
    : undefined;
  const selectedMicrophoneLabel =
    selectedEntry.kind === "device" && selectedMicrophone
      ? selectedDevice?.label || selectedEntry.label || gt`Saved microphone`
      : gt`System default`;
  return (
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
      {permissionNeeded && assemblyAi ? (
        <Button
          type="button"
          size="xs"
          variant="outline"
          disabled={loadingMicrophones}
          onClick={() => void allowAccess()}
        >
          <T>Allow microphone access</T>
        </Button>
      ) : null}
      {microphoneError ? (
        <p role="alert" className="text-xs text-muted-foreground">
          {microphoneError}
        </p>
      ) : null}
    </section>
  );
}
