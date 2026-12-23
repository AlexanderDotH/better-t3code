import {
  isClosedVisualizationFence,
  normalizeVisualizationFormat,
} from "@t3tools/client-runtime/visualizations/model";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { AGENT_APP_FENCE_LANGUAGE, AGENT_UI_FENCE_LANGUAGE } from "@t3tools/shared/agentUi";
import { lazy, Suspense, type ReactNode } from "react";

import { AgentAppPlaceholder } from "../../components/agent-ui/AgentAppPlaceholder";
import { RenderErrorBoundary } from "../../components/RenderErrorBoundary";
import { fnv1a32 } from "../../lib/diffRendering";

const VisualizationBlock = lazy(() =>
  import("../../components/visualizations/VisualizationBlock").then((module) => ({
    default: module.VisualizationBlock,
  })),
);
const AgentUiChatBlock = lazy(() =>
  import("../../components/agent-ui/AgentUiChatBlock").then((module) => ({
    default: module.AgentUiChatBlock,
  })),
);

interface BetterT3FenceInput {
  /** The markdown renderer's shared state; only these fields are read. */
  readonly renderer: {
    readonly visualizationsEnabled: boolean;
    readonly agentUiEnabled: boolean | null;
    readonly onVisualizationAction?: ((prompt: string) => void) | undefined;
    readonly isStreaming: boolean;
    readonly resolvedTheme: "light" | "dark";
    readonly environmentId: string | null | undefined;
    readonly threadRef: ScopedThreadRef | null | undefined;
    readonly cwd: string | null | undefined;
    readonly streamId: string | undefined;
    readonly messageId: string | undefined;
    readonly openExternalLink: (url: string) => unknown;
  };
  readonly language: string | undefined;
  readonly code: string;
  /** The whole markdown source and where this fence sits in it. */
  readonly text: string;
  readonly fenceStart: number | undefined;
  readonly fenceEnd: number | undefined;
  readonly blockOffset: number;
  /** The plain `<pre>` shown while a block loads or after it failed. */
  readonly fallback: ReactNode;
  readonly highlightedCode: ReactNode;
  readonly isClosed: () => boolean;
}

/**
 * The fences Better T3 draws itself: visualizations, Agent UI and saved apps. Returns undefined
 * for every other fence, which the markdown renderer then handles.
 */
export function renderBetterT3Fence(input: BetterT3FenceInput): ReactNode | undefined {
  const { renderer, language, code, text, fenceStart, fenceEnd, fallback, highlightedCode } = input;
  const { resolvedTheme, isStreaming, onVisualizationAction, agentUiEnabled, messageId } = renderer;
  const visualizationFormat = renderer.visualizationsEnabled
    ? normalizeVisualizationFormat(language)
    : null;
  if (
    visualizationFormat &&
    fenceStart !== undefined &&
    fenceEnd !== undefined &&
    isClosedVisualizationFence(text.slice(fenceStart, fenceEnd))
  ) {
    return (
      <RenderErrorBoundary
        resetKeys={[code, visualizationFormat, resolvedTheme]}
        fallback={fallback}
      >
        <Suspense fallback={fallback}>
          <VisualizationBlock
            format={visualizationFormat}
            source={code}
            theme={resolvedTheme}
            {...(onVisualizationAction ? { onAction: onVisualizationAction } : {})}
          />
        </Suspense>
      </RenderErrorBoundary>
    );
  }
  if (agentUiEnabled === null && language === AGENT_APP_FENCE_LANGUAGE) {
    return <AgentAppPlaceholder />;
  }
  if (
    agentUiEnabled &&
    (language === AGENT_UI_FENCE_LANGUAGE || language === AGENT_APP_FENCE_LANGUAGE)
  ) {
    const app = language === AGENT_APP_FENCE_LANGUAGE;
    return (
      <RenderErrorBoundary
        resetKeys={[code, resolvedTheme]}
        fallback={<AgentAppPlaceholder failed={!isStreaming} />}
      >
        <Suspense fallback={<AgentAppPlaceholder />}>
          <AgentUiChatBlock
            code={code}
            language={language}
            isStreaming={isStreaming && !input.isClosed()}
            theme={resolvedTheme}
            stateKey={JSON.stringify([
              renderer.environmentId,
              renderer.threadRef?.threadId ?? renderer.cwd,
              renderer.streamId ?? messageId ?? fnv1a32(text),
              input.blockOffset + (fenceStart ?? 0),
            ])}
            messageId={messageId ?? null}
            onOpenUrl={(url) => void renderer.openExternalLink(url)}
          >
            {app ? null : highlightedCode}
          </AgentUiChatBlock>
        </Suspense>
      </RenderErrorBoundary>
    );
  }
  return undefined;
}
