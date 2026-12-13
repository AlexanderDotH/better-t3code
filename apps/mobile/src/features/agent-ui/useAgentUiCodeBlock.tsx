import { ActivityIndicator } from "react-native";
import { useAtomValue } from "@effect/atom-react";
import { resolveBetterT3FeatureFlag, type EnvironmentId } from "@t3tools/contracts";
import { AGENT_APP_FENCE_LANGUAGE, AGENT_UI_FENCE_LANGUAGE } from "@t3tools/shared/agentUi";
import { lazy, Suspense, use, useCallback, useMemo, type ReactNode } from "react";

import { isClosedNativeVisualization } from "../../native/nativeVisualization";
import type {
  MarkdownCodeBlockRenderer,
  NativeMarkdownTextStyle,
} from "../../native/SelectableMarkdownText.types";
import { serverEnvironment } from "../../state/server";
import { AgentUiMessageContext } from "./context";

// Loads OpenUI and its zod schemas only once a thread shows a block.
const AgentUiChatBlock = lazy(() =>
  import("./AgentUiChatBlock").then((module) => ({ default: module.AgentUiChatBlock })),
);

/** Draws `openui` and `openui-app` fences of an assistant message as native UI when enabled. */
export function useAgentUiCodeBlock(
  environmentId: EnvironmentId,
  markdown: string,
  textStyle: NativeMarkdownTextStyle,
): MarkdownCodeBlockRenderer | undefined {
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const message = use(AgentUiMessageContext);
  const messageId = message?.messageId ?? null;
  const messageStreaming = message?.streaming ?? false;
  const enabled =
    messageId !== null &&
    config?.environment.capabilities.agentUiVersion === 1 &&
    resolveBetterT3FeatureFlag(config.settings.betterT3Environment, "chat.agentUi");
  const pending =
    messageId !== null && config == null && markdown.includes(AGENT_APP_FENCE_LANGUAGE);
  const source = useMemo(
    () => (enabled && markdown.includes("openui") ? new TextEncoder().encode(markdown) : null),
    [enabled, markdown],
  );
  const render = useCallback<MarkdownCodeBlockRenderer>(
    (block) => {
      const language = block.language ?? "";
      if (pending && language === AGENT_APP_FENCE_LANGUAGE) return <ActivityIndicator />;
      if (!source || messageId === null) return null;
      if (language !== AGENT_UI_FENCE_LANGUAGE && language !== AGENT_APP_FENCE_LANGUAGE) {
        return null;
      }
      return (
        <Suspense fallback={<ActivityIndicator />}>
          <AgentUiChatBlock
            code={block.code}
            language={language}
            streaming={messageStreaming && !isClosedNativeVisualization(source, block)}
            blockKey={JSON.stringify([environmentId, messageId, block.beg ?? 0])}
            messageId={messageId}
            textStyle={textStyle}
          />
        </Suspense>
      );
    },
    [environmentId, messageId, messageStreaming, pending, source, textStyle],
  );
  return enabled || pending ? render : undefined;
}

/** Tells the agent UI blocks below which assistant message they belong to. */
export function AgentUiMessageScope(props: {
  readonly messageId: string;
  readonly streaming: boolean;
  readonly children: ReactNode;
}) {
  return (
    <AgentUiMessageContext value={{ messageId: props.messageId, streaming: props.streaming }}>
      {props.children}
    </AgentUiMessageContext>
  );
}
