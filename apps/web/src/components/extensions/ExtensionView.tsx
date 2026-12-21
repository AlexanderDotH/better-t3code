import {
  extensionViewHeight,
  extensionViewResult,
  parseExtensionAction,
} from "@t3tools/client-runtime/state/extensions";
import type { ExtensionPackage, ExtensionsResult } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useEffect, useRef, useState } from "react";
import { useStableCallback } from "~/hooks/useStableCallback";
import { useTheme } from "~/hooks/useTheme";
import { Button } from "../ui/button";
import type { ExtensionAction } from "./useExtensions";

export type ExtensionActionReply = ExtensionsResult & { error?: string };

export function ExtensionView({
  pkg,
  view,
  decision,
  invoke,
}: {
  pkg: ExtensionPackage;
  /** The complete document; a new one needs a new key, as a second load stops the frame. */
  view: string;
  decision: { action: string; result: unknown; error?: string } | null;
  invoke: (
    action: ExtensionAction,
    args: Record<string, unknown>,
  ) => Promise<ExtensionActionReply | null>;
}) {
  const gt = useGT();
  const { resolvedTheme } = useTheme();
  const frame = useRef<HTMLIFrameElement>(null);
  const loaded = useRef(false);
  const [left, setLeft] = useState(false);
  const [height, setHeight] = useState<number | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- relay the host's decision only to the mounted package frame
  useEffect(() => {
    if (decision && loaded.current && !left)
      frame.current?.contentWindow?.postMessage(
        extensionViewResult(decision.action, decision.result, decision.error),
        "*",
      );
  }, [decision, left]);
  const onMessage = useStableCallback(async (event: MessageEvent<unknown>) => {
    const source = frame.current?.contentWindow;
    if (!source || event.source !== source || event.origin !== "null" || left) return;
    const size = extensionViewHeight(event.data);
    if (size) return setHeight(size);
    const message = parseExtensionAction(event.data);
    if (!message) return;
    const action = pkg.manifest.actions.find((item) => item.id === message.action);
    if (!action) return;
    const reply = await invoke(action, message.args);
    if (frame.current?.contentWindow === source)
      source.postMessage(
        extensionViewResult(
          action.id,
          reply?.pending ? { pending: true } : reply?.result,
          reply ? reply.error : gt`Extension action failed or was cancelled.`,
        ),
        "*",
      );
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listen only while this sandboxed document is mounted
  useEffect(() => {
    const listener = (event: MessageEvent<unknown>) => void onMessage(event);
    window.addEventListener("message", listener);
    return () => window.removeEventListener("message", listener);
  }, [onMessage]);
  if (left)
    return (
      <div className="flex items-center justify-between text-sm">
        {gt`The extension left its page and was stopped.`}
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            loaded.current = false;
            setLeft(false);
          }}
        >{gt`Reload`}</Button>
      </div>
    );
  return (
    <iframe
      ref={frame}
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      srcDoc={view}
      title={pkg.manifest.title}
      style={{ colorScheme: resolvedTheme, ...(height ? { height } : {}) }}
      onLoad={() => {
        if (loaded.current) setLeft(true);
        loaded.current = true;
      }}
      className="block h-[min(60dvh,38rem)] max-h-[min(60dvh,38rem)] w-full rounded-lg border-0"
    />
  );
}
