import { AGENT_APP_FENCE_LANGUAGE } from "@t3tools/shared/agentUi";
import { Fragment, isValidElement, useMemo, useState, type ReactNode } from "react";
import { markdownActionBlocks, markdownFragmentTaskPress } from "./markdownActionBlocks";
import { MarkdownTableActions, MarkdownTerminalAction } from "./MarkdownBlockActions";
import { Platform } from "react-native";
import { useGT } from "gt-react-native";
import type { AssistantCitation } from "@t3tools/contracts";
import { parseAssistantCitationHref } from "@t3tools/shared/assistantCitations";
import { markdownNativeTaskOffsets } from "@t3tools/shared/markdownTaskList";
import { AssistantCitationSheet } from "../components/AssistantCitationSheet";
import { copyTextWithHaptic } from "../lib/copyTextWithHaptic";
import type { SelectableMarkdownTextProps } from "./SelectableMarkdownText.types";

import { MobileEnrichedMarkdownText } from "./EnrichedMarkdownText";
import { themeColorWithAlpha } from "../lib/mobileTheme";
import { useUniwindTheme } from "../lib/useUniwindTheme";
import { markdownReferenceDefinitions, withReferenceDefinitions } from "../lib/markdownDocument";

export type {
  MarkdownCodeBlockRenderer,
  MarkdownCodeBlockRequest,
  MarkdownFileContextMenu,
  MarkdownFileContextMenuAction,
  MarkdownImageRenderer,
  MarkdownImageRequest,
  MarkdownImageSourceResolver,
  MarkdownLinkCustomization,
  NativeMarkdownTextStyle,
  SelectableMarkdownSkill,
} from "./SelectableMarkdownText.types";

function useMarkdownActionBlocks(markdown: string) {
  return useMemo(() => markdownActionBlocks(markdown), [markdown]);
}

export function SelectableMarkdownText({
  renderNativeFragment,
  ...props
}: SelectableMarkdownTextProps & {
  readonly renderNativeFragment?: (
    fragment: SelectableMarkdownTextProps,
    range: { readonly start: number; readonly end: number },
  ) => ReactNode;
}) {
  const [citation, setCitation] = useState<AssistantCitation | null>(null);
  const gt = useGT();
  const hasCitations = props.markdown.includes("t3-citation:");
  const theme = useUniwindTheme();
  const selectionColor = themeColorWithAlpha(theme["--color-focus"], 0.32);
  const selectionHandleColor = theme["--color-focus"];
  const textStyle =
    Platform.OS === "android"
      ? { selectionColor, selectionHandleColor, ...props.textStyle }
      : props.textStyle;
  const textProps: SelectableMarkdownTextProps = {
    ...props,
    textStyle,
    onLinkPress: hasCitations
      ? (href) => {
          const quote = parseAssistantCitationHref(href);
          if (quote) setCitation(quote);
          else props.onLinkPress?.(href);
        }
      : props.onLinkPress,
    fileContextMenu: hasCitations
      ? (href) =>
          parseAssistantCitationHref(href)
            ? {
                title: gt`Assistant quote`,
                actions: [
                  { id: "open-quote", title: gt`Open quote` },
                  { id: "copy-quote", title: gt`Copy quote` },
                ],
              }
            : props.fileContextMenu?.(href)
      : props.fileContextMenu,
    onFileContextMenuAction: hasCitations
      ? (href, actionId) => {
          const quote = parseAssistantCitationHref(href);
          if (quote) {
            if (actionId === "open-quote") setCitation(quote);
            else if (actionId === "copy-quote") copyTextWithHaptic(quote.text);
          } else props.onFileContextMenuAction?.(href, actionId);
        }
      : props.onFileContextMenuAction,
  };
  const markdown = props.markdown;
  const blocks = useMarkdownActionBlocks(markdown);
  const actions = blocks.flatMap((block) => {
    const replacement = block.kind === "code" ? props.renderCodeBlock?.(block.request) : null;
    const terminal = block.kind === "code" && props.onRunCommand && block.runnable;
    return block.kind === "table" || isValidElement(replacement) || terminal
      ? [{ block, replacement }]
      : [];
  });
  const definitions = actions.length > 0 ? markdownReferenceDefinitions(markdown) : [];
  const taskOffsets =
    actions.length > 0 && textProps.onTaskListItemPress ? markdownNativeTaskOffsets(markdown) : [];
  const fragmentProps = (start: number, end: number): SelectableMarkdownTextProps => {
    if (start === 0 && end === markdown.length) return textProps;
    const onTaskListItemPress = markdownFragmentTaskPress(
      taskOffsets,
      start,
      textProps.onTaskListItemPress,
    );
    return {
      ...textProps,
      markdown: withReferenceDefinitions(markdown.slice(start, end), definitions),
      ...(onTaskListItemPress ? { onTaskListItemPress } : {}),
    };
  };
  const renderFragment = (start: number, end: number, fragment = fragmentProps(start, end)) =>
    renderNativeFragment ? (
      renderNativeFragment(fragment, { start, end })
    ) : (
      <MobileEnrichedMarkdownText {...fragment} />
    );
  const parts: ReactNode[] = [];
  const apps: ReactNode[] = [];
  let offset = 0;
  for (const { block, replacement } of actions) {
    if (block.start > offset)
      parts.push(<Fragment key={`text:${offset}`}>{renderFragment(offset, block.start)}</Fragment>);
    const fragment = fragmentProps(block.start, block.end);
    const rendered =
      block.kind === "table" ? (
        <MarkdownTableActions markdown={block.markdown} csv={block.csv} textProps={fragment}>
          {renderFragment(block.start, block.end, fragment)}
        </MarkdownTableActions>
      ) : isValidElement(replacement) ? (
        replacement
      ) : (
        <MarkdownTerminalAction command={block.request.code.trim()} textProps={fragment}>
          {renderFragment(block.start, block.end, fragment)}
        </MarkdownTerminalAction>
      );
    const target =
      block.kind === "code" &&
      block.request.language === AGENT_APP_FENCE_LANGUAGE &&
      isValidElement(replacement)
        ? apps
        : parts;
    target.push(<Fragment key={`block:${block.start}`}>{rendered}</Fragment>);
    offset = block.end;
  }
  if (offset === 0)
    parts.push(<Fragment key="text:0">{renderFragment(0, markdown.length)}</Fragment>);
  else if (offset < markdown.length)
    parts.push(
      <Fragment key={`text:${offset}`}>{renderFragment(offset, markdown.length)}</Fragment>,
    );
  return (
    <>
      {parts}
      {apps}
      {citation ? (
        <AssistantCitationSheet citation={citation} onClose={() => setCitation(null)} />
      ) : null}
    </>
  );
}
