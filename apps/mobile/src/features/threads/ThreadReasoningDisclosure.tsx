import { liveThoughtLine } from "@t3tools/client-runtime/work-log/presentation";
import {
  formatReasoningDuration,
  reasoningDurationMs,
  reasoningTraceParts,
} from "@t3tools/client-runtime/work-log/reasoning";
import * as DateTime from "effect/DateTime";
import type { ReactNode } from "react";
import { Pressable, View, type ColorValue } from "react-native";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import type { ThreadFeedActivity } from "@t3tools/client-runtime/work-log/thread-feed";
import { useMobileInterfaceTranslator } from "../../localization/useMobileInterfaceTranslator";
import { ThreadDisclosureChevron } from "./thread-work-log";

export function ThreadReasoningHeader(props: {
  readonly traces: ReadonlyArray<ThreadFeedActivity>;
  readonly active: boolean;
  readonly expanded: boolean;
  readonly iconColor: ColorValue;
  readonly onToggle: () => void;
}) {
  const t = useMobileInterfaceTranslator();
  const label = t.message(props.active ? "chat.timeline.thinking" : "chat.timeline.thought");
  const duration = props.active
    ? null
    : reasoningDurationMs(
        props.traces.map((trace) => {
          const item = trace.projectedItem.item;
          return item.startedAt == null
            ? {}
            : { createdAt: trace.createdAt, updatedAt: DateTime.formatIso(item.updatedAt) };
        }),
      );
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded: props.expanded }}
      onPress={props.onToggle}
      className="mb-1 min-h-11 max-w-full shrink flex-row items-center gap-2 self-start rounded-full border border-border-subtle bg-grouped-card px-3 active:bg-subtle-strong"
    >
      <SymbolView name="brain" size={17} tintColor={props.iconColor} type="monochrome" />
      <AppText className="shrink text-sm font-t3-medium text-foreground">{label}</AppText>
      {props.traces.length > 1 ? (
        <AppText className="text-sm tabular-nums text-foreground-muted">
          {t.number(props.traces.length)}
        </AppText>
      ) : null}
      {duration !== null ? (
        <AppText className="text-xs tabular-nums text-foreground-muted">
          {formatReasoningDuration(duration, t)}
        </AppText>
      ) : null}
      <ThreadDisclosureChevron
        expanded={props.expanded}
        collapsedDirection="right"
        size={12}
        tintColor={props.iconColor}
      />
    </Pressable>
  );
}

export function ThreadReasoningDetails(props: {
  readonly traces: ReadonlyArray<ThreadFeedActivity>;
  readonly expandedRows: Readonly<Record<string, boolean>>;
  readonly anchorKey: string;
  readonly iconColor: ColorValue;
  readonly onToggleRow: (id: string, anchorKey: string) => void;
  readonly onCopy: (id: string, text: string) => void;
  readonly renderMarkdown: (text: string) => ReactNode;
}) {
  const t = useMobileInterfaceTranslator();
  return (
    <View className="mb-2 ms-4 gap-1 border-s border-border ps-3">
      {props.traces.map((trace) => {
        const text = trace.workEntry.detail ?? trace.summary;
        const { title, detail } = reasoningTraceParts(text);
        const expanded = props.expandedRows[trace.id] === true;
        if (detail === null)
          return (
            <View key={trace.id} className="py-1">
              {props.renderMarkdown(title || text)}
            </View>
          );
        return (
          <View key={trace.id}>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded }}
              onPress={() => props.onToggleRow(trace.id, props.anchorKey)}
              onLongPress={() => props.onCopy(trace.id, text)}
              className="min-h-11 flex-row items-center gap-2 self-start rounded-lg px-1 active:bg-subtle"
            >
              <AppText
                numberOfLines={2}
                className="min-w-0 shrink text-sm font-t3-medium text-foreground"
              >
                {liveThoughtLine(title) || t.message("chat.timeline.thought")}
              </AppText>
              <ThreadDisclosureChevron
                expanded={expanded}
                collapsedDirection="right"
                size={12}
                tintColor={props.iconColor}
              />
            </Pressable>
            {expanded ? props.renderMarkdown(detail) : null}
          </View>
        );
      })}
    </View>
  );
}
