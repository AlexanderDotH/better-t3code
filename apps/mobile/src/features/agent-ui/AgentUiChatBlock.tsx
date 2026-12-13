import type { ParseResult } from "@openuidev/react-lang";
import { AGENT_APP_FENCE_LANGUAGE, parseAgentAppBlock } from "@t3tools/shared/agentUi";
import { StackActions, useIsFocused, useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { use, useEffect, useState, type ReactNode } from "react";
import { ActivityIndicator, Pressable, View } from "react-native";
import { SymbolView } from "../../components/ui/AppSymbol";
import { useReducedMotion } from "react-native-reanimated";

import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { RenderErrorBoundary } from "../../components/RenderErrorBoundary";
import { copyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { CodeBlockFrame, CodeBlockHeaderButton } from "../../native/CodeBlockFrame";
import type { NativeMarkdownTextStyle } from "../../native/SelectableMarkdownText.types";
import { AgentAppSaveBar } from "../agent-apps/AgentAppSaveBar";
import { OpenSavedAppButton } from "../agent-apps/OpenSavedAppButton";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { agentUiBuildUp, agentUiExpandedBlocks, agentUiStateStore } from "./agentUiLogic";
import { AgentUiView, type AgentUiViewProps } from "./AgentUiView";
import { AgentUiBuildUpContext, AgentUiChatHostContext } from "./context";

export interface AgentUiChatBlockProps {
  readonly code: string;
  readonly language: string;
  /** The message is streaming and this fence has not closed yet. */
  readonly streaming: boolean;
  /** Identifies this block across row remounts: message and fence position. */
  readonly blockKey: string;
  readonly messageId: string;
  readonly textStyle: NativeMarkdownTextStyle;
}

/** Render saved app proposals as attachments below the assistant reply. */
export function AgentUiChatBlock(props: AgentUiChatBlockProps) {
  const gt = useGT();
  const host = use(AgentUiChatHostContext);
  const { chatPresentation } = useAppearancePreferences();
  const reducedMotion = useReducedMotion();
  const [expanded, setExpanded] = useState(false);
  const [showSource, setShowSource] = useState(false);
  const [parsed, setParsed] = useState<{ code: string; hasRoot: boolean } | null>(null);
  const isApp = props.language === AGENT_APP_FENCE_LANGUAGE;
  const app = isApp ? parseAgentAppBlock(props.code) : null;
  const document = isApp ? (app?.document ?? "") : props.code;
  const broken =
    !props.streaming &&
    ((isApp && app === null) ||
      document.trim() === "" ||
      (parsed?.code === document && !parsed.hasRoot));
  // Classic chat fades new rows in; Better T3 chat follows its presentation motion switch.
  const motion =
    !reducedMotion &&
    (chatPresentation.mode !== "better-t3" || chatPresentation.presentationMotion);
  const navigation = useNavigation();
  // Coming back from full screen remounts the view so it shows the values set there.
  const focused = useIsFocused();
  const send = host?.send;
  const expand = () => {
    agentUiExpandedBlocks.set(props.blockKey, {
      document,
      title: app?.name || null,
      send,
      continueDisabledReason: host?.disabledReason ?? null,
    });
    navigation.dispatch(StackActions.push("AgentUiFullscreen", { blockKey: props.blockKey }));
  };

  const sourceLabel = showSource ? gt`Show UI` : gt`Show source`;
  const view = (
    <RenderErrorBoundary
      resetKeys={[document]}
      renderFallback={() => (
        <Text className="text-xs text-foreground-muted">{gt`This UI could not be shown.`}</Text>
      )}
    >
      <BuildUpScope
        key={focused ? "focused" : "behind"}
        blockKey={props.blockKey}
        live={props.streaming && motion}
      >
        <StoredAgentUiView
          blockKey={props.blockKey}
          document={document}
          streaming={props.streaming}
          onContinue={
            send
              ? (message) =>
                  void send(message).catch(() => Dialog.alert(gt`Could not send the message.`))
              : undefined
          }
          continueDisabledReason={host?.disabledReason ?? null}
          onParseResult={(result: ParseResult | null) =>
            setParsed({ code: document, hasRoot: result?.root != null })
          }
        />
      </BuildUpScope>
    </RenderErrorBoundary>
  );
  if (isApp) {
    const title = app?.name || gt({ context: "one saved agent app" })`App`;
    const toggle = () => {
      if (props.streaming || expanded) setExpanded(!expanded);
      else expand();
    };
    return (
      <View className="overflow-hidden rounded-2xl border border-border bg-card">
        <View className="flex-row items-center gap-3 border-b border-border p-3">
          <SymbolView
            name="square.grid.2x2"
            size={18}
            tintColorClassName="accent-foreground-muted"
          />
          <View className="min-w-0 flex-1 gap-0.5">
            <Text className="font-t3-medium text-sm" numberOfLines={1}>
              {title}
            </Text>
            {props.streaming ? (
              <View className="flex-row items-center gap-1.5">
                <ActivityIndicator size="small" />
                <Text className="text-xs text-foreground-muted">{gt`Building app…`}</Text>
              </View>
            ) : app?.description ? (
              <Text numberOfLines={1} className="text-xs text-foreground-muted">
                {app.description}
              </Text>
            ) : null}
          </View>
          {app && !props.streaming && host ? (
            <OpenSavedAppButton
              block={app}
              environmentId={host.environmentId}
              threadId={host.threadId}
              textStyle={props.textStyle}
            />
          ) : null}

          {!broken && (
            <CodeBlockHeaderButton
              icon={
                expanded
                  ? "arrow.down.right.and.arrow.up.left"
                  : "arrow.up.left.and.arrow.down.right"
              }
              label={expanded ? gt`Show less` : props.streaming ? gt`Expand` : gt`Show full screen`}
              textStyle={props.textStyle}
              onPress={toggle}
            />
          )}
        </View>
        {broken ? (
          <Text className="p-3 text-xs text-foreground-muted">{gt`This UI could not be shown.`}</Text>
        ) : (
          <View className="gap-3 p-3">
            <View className={expanded ? "" : "max-h-60 overflow-hidden"}>
              <View
                pointerEvents={expanded ? "auto" : "none"}
                accessibilityElementsHidden={!expanded}
                importantForAccessibility={expanded ? "auto" : "no-hide-descendants"}
              >
                {document.trim() ? view : null}
              </View>
              {!expanded && (
                <Pressable accessible={false} onPress={toggle} className="absolute inset-0" />
              )}
            </View>
            {app && !props.streaming && host ? (
              <AgentAppSaveBar
                block={app}
                messageId={props.messageId}
                environmentId={host.environmentId}
                threadId={host.threadId}
              />
            ) : null}
          </View>
        )}
      </View>
    );
  }
  const header = props.streaming ? null : (
    <>
      {broken || props.streaming || showSource ? null : (
        <CodeBlockHeaderButton
          icon="arrow.up.left.and.arrow.down.right"
          label={gt`Show full screen`}
          textStyle={props.textStyle}
          onPress={expand}
        />
      )}
      {broken ? null : (
        <CodeBlockHeaderButton
          icon={showSource ? "eye" : "chevron.left.forwardslash.chevron.right"}
          label={sourceLabel}
          textStyle={props.textStyle}
          onPress={() => setShowSource(!showSource)}
        />
      )}
      <CodeBlockHeaderButton
        icon="doc.on.doc"
        label={gt`Copy code`}
        textStyle={props.textStyle}
        onPress={() => copyTextWithHaptic(props.code)}
      />
    </>
  );
  const source = (
    <Text
      selectable
      className="p-3"
      style={{
        color: props.textStyle.codeColor,
        fontFamily: props.textStyle.monoFontFamily,
        fontSize: props.textStyle.fontSize * 0.9,
        lineHeight: props.textStyle.fontSize * 0.9 * 1.45,
      }}
    >
      {props.code}
    </Text>
  );
  const label = "openui";

  if (showSource || broken) {
    return (
      <CodeBlockFrame label={label} textStyle={props.textStyle} actions={header}>
        {broken ? (
          <Text className="px-3 pt-2 text-xs text-foreground-muted">
            {gt`This UI could not be shown.`}
          </Text>
        ) : null}
        {source}
      </CodeBlockFrame>
    );
  }

  return (
    <CodeBlockFrame label={label} textStyle={props.textStyle} actions={header}>
      <View className="gap-3 p-3">{view}</View>
    </CodeBlockFrame>
  );
}

/** Each mount of the rendered UI opens the registry's remount window for its first commit. */
function BuildUpScope(props: {
  readonly blockKey: string;
  readonly live: boolean;
  readonly children: ReactNode;
}) {
  useState(() => agentUiBuildUp.beginMount(props.blockKey));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- closes the build-up registry's remount window once the first commit is on screen
  useEffect(() => agentUiBuildUp.endMount(props.blockKey), [props.blockKey]);
  return (
    <AgentUiBuildUpContext value={{ blockKey: props.blockKey, live: props.live }}>
      {props.children}
    </AgentUiBuildUpContext>
  );
}

/** Reads the block's remembered values each time it mounts, and keeps them up to date. */
function StoredAgentUiView({
  blockKey,
  ...props
}: Omit<AgentUiViewProps, "initialState" | "onStateUpdate"> & { readonly blockKey: string }) {
  const [initialState] = useState(() => agentUiStateStore.read(blockKey));
  return (
    <AgentUiView
      {...props}
      initialState={initialState}
      onStateUpdate={(state) => agentUiStateStore.write(blockKey, state)}
    />
  );
}
