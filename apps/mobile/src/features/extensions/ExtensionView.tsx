import {
  extensionMobileDocument,
  extensionAgentPrompt,
  extensionViewResult,
  parseExtensionAction,
} from "@t3tools/client-runtime/state/extensions";
import {
  CommandId,
  MessageId,
  type ScopedThreadRef,
  type ExtensionPackage,
} from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useRef, useState } from "react";
import { View } from "react-native";
import { WebView } from "react-native-webview";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { uuidv4 } from "../../lib/uuid";
import { enqueueThreadOutboxMessage } from "../../state/thread-outbox";
import { useHtmlRenderTheme } from "../threads/HtmlRenderWebView";

export function ExtensionView({
  html,
  pkg,
  thread,
  onAction,
}: {
  html: string;
  pkg: ExtensionPackage;
  thread: ScopedThreadRef | null;
  onAction: (action: string, args: Record<string, unknown>) => Promise<unknown>;
}) {
  const gt = useGT();
  const theme = useHtmlRenderTheme();
  const view = useRef<WebView<object> | null>(null);
  const reviewing = useRef(false);
  const [failed, setFailed] = useState(false);
  const [token, setToken] = useState(() => uuidv4());
  const source = { html: extensionMobileDocument(html, theme, token) };
  const crash = () => setFailed(true);
  if (failed)
    return (
      <Button
        label={gt`Reload view`}
        onPress={() => {
          setToken(uuidv4());
          setFailed(false);
        }}
      />
    );
  return (
    <View className="h-[540px] overflow-hidden rounded-xl bg-grouped-card">
      <WebView<object>
        ref={view}
        source={source}
        accessibilityLabel={pkg.manifest.title}
        incognito
        allowFileAccess={false}
        allowFileAccessFromFileURLs={false}
        allowUniversalAccessFromFileURLs={false}
        sharedCookiesEnabled={false}
        thirdPartyCookiesEnabled={false}
        setSupportMultipleWindows={false}
        javaScriptCanOpenWindowsAutomatically={false}
        mixedContentMode="never"
        nestedScrollEnabled
        originWhitelist={["*"]}
        onShouldStartLoadWithRequest={(request) =>
          request.url === "about:blank" || request.url === "about:srcdoc"
        }
        onError={crash}
        onRenderProcessGone={crash}
        onContentProcessDidTerminate={crash}
        onMessage={(event) => {
          const message = parseExtensionAction(event.nativeEvent.data, token);
          const target = view.current;
          if (
            !target ||
            !message ||
            !pkg.manifest.actions.some((item) => item.id === message.action)
          )
            return;
          const respond = (result: unknown, error?: string) => {
            if (view.current !== target) return;
            // oxlint-disable-next-line unicorn/require-post-message-target-origin -- React Native WebView sends a string to its own document.
            target.postMessage(JSON.stringify(extensionViewResult(message.action, result, error)));
          };
          void onAction(message.action, message.args)
            .then(async (value) => {
              const text = extensionAgentPrompt(pkg, message.action, value);
              if (!thread || !text) return respond(value);
              if (view.current !== target || reviewing.current) return;
              reviewing.current = true;
              const confirmAndSend = async () => {
                const accepted = await new Promise<boolean>((resolve) =>
                  Dialog.confirm({
                    title: gt`Send this message from ${{ server: pkg.manifest.title }}?`,
                    message: text,
                    confirmText: gt`Send message`,
                    onConfirm: () => resolve(true),
                    onCancel: () => resolve(false),
                  }),
                );
                if (!accepted || view.current !== target) return respond({ sent: false });
                await enqueueThreadOutboxMessage({
                  ...thread,
                  messageId: MessageId.make(uuidv4()),
                  commandId: CommandId.make(uuidv4()),
                  text,
                  attachments: [],
                  dispatchMode: "queue",
                  createdAt: new Date().toISOString(),
                });
                respond({ sent: true });
              };
              await confirmAndSend().finally(() => {
                reviewing.current = false;
              });
            })
            .catch((error: unknown) =>
              respond(null, error instanceof Error ? error.message : String(error)),
            );
        }}
      />
    </View>
  );
}
