import type { ContextWindowSnapshot } from "@t3tools/client-runtime/context-window";
import { memo, useState } from "react";
import { Pressable, View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { useMobileInterfaceTranslator } from "../../localization/useMobileInterfaceTranslator";
import { contextMeterPresentation } from "./context-meter-presentation";
import { ThreadDetailSheet } from "./ThreadDetailSheet";
import { ThreadContextMeterRing } from "./ThreadContextMeterRing";
import { Button } from "../../components/ui/Button";
import { ListToggleRow } from "../../components/ui/ListToggleRow";

interface ThreadContextMeterProps {
  readonly snapshot: ContextWindowSnapshot;
  readonly showRing: boolean;
  readonly onCompact?: () => void;
  readonly compactDisabledReason?: string | null;
  readonly resumeCompaction?: {
    readonly keepFullHistory: boolean;
    readonly onKeepFullHistoryChange: (keep: boolean) => void;
  };
}

function DetailRow(props: { readonly label: string; readonly value: string }) {
  return (
    <View accessible className="flex-row items-center justify-between gap-4 py-2">
      <Text className="shrink text-sm text-foreground-muted">{props.label}</Text>
      <Text className="shrink text-right text-base font-t3-medium text-foreground">
        {props.value}
      </Text>
    </View>
  );
}

function ContextDetailSheet(
  props: ThreadContextMeterProps & {
    readonly presentation: ReturnType<typeof contextMeterPresentation>;
    readonly onClose: () => void;
  },
) {
  const translator = useMobileInterfaceTranslator();
  return (
    <ThreadDetailSheet
      title={translator.message("chat.contextMeter.title")}
      onClose={props.onClose}
    >
      {props.resumeCompaction ? (
        <ListToggleRow
          label={translator.message("mobile.composer.keepFullHistory")}
          description={translator.message(
            props.resumeCompaction.keepFullHistory
              ? "chat.compact.olderSessionTokens"
              : "mobile.composer.compactBeforeSend",
            { tokens: props.presentation.usedTokens },
          )}
          value={props.resumeCompaction.keepFullHistory}
          onValueChange={props.resumeCompaction.onKeepFullHistoryChange}
        />
      ) : null}
      <DetailRow
        label={translator.message("chat.contextMeter.usedTokens")}
        value={props.presentation.usedTokens}
      />
      <DetailRow
        label={translator.message("chat.contextMeter.limit")}
        value={props.presentation.limit}
      />
      <DetailRow
        label={translator.message("chat.contextMeter.percentage")}
        value={props.presentation.percentage}
      />
      {props.snapshot.totalProcessedTokens != null ? (
        <DetailRow
          label={translator.message("chat.contextMeter.processed")}
          value={translator.number(props.snapshot.totalProcessedTokens)}
        />
      ) : null}
      {props.snapshot.cost ? (
        <DetailRow
          label={translator.message("mobile.composer.cost")}
          value={`${props.snapshot.cost.currency} ${translator.number(props.snapshot.cost.amount, { minimumFractionDigits: Math.abs(props.snapshot.cost.amount) > 0 && Math.abs(props.snapshot.cost.amount) < 0.01 ? 4 : 2, maximumFractionDigits: 4 })}`}
        />
      ) : null}
      {props.snapshot.compactsAutomatically ? (
        <Text className="py-2 text-sm text-foreground-muted">
          {props.snapshot.autoCompactThreshold
            ? translator.message("mobile.composer.autoCompactThreshold", {
                tokens: translator.number(props.snapshot.autoCompactThreshold),
              })
            : translator.message("chat.contextMeter.autoCompact")}
        </Text>
      ) : null}
      {props.onCompact ? (
        <Button
          label={translator.message("chat.contextMeter.compact")}
          disabled={Boolean(props.compactDisabledReason)}
          onPress={() => {
            props.onClose();
            props.onCompact?.();
          }}
        />
      ) : null}
      {props.compactDisabledReason ? (
        <Text className="py-2 text-xs text-foreground-muted">{props.compactDisabledReason}</Text>
      ) : null}
    </ThreadDetailSheet>
  );
}

export const ThreadContextMeter = memo(function ThreadContextMeter(props: ThreadContextMeterProps) {
  const translator = useMobileInterfaceTranslator();
  const [detailsOpen, setDetailsOpen] = useState(false);
  const presentation = contextMeterPresentation(props.snapshot, translator);
  const nextSend = props.resumeCompaction
    ? translator.message(
        props.resumeCompaction.keepFullHistory
          ? "mobile.composer.keepHistory"
          : "mobile.composer.compactOnSend",
      )
    : null;

  return (
    <>
      <Pressable
        accessible
        accessibilityRole="button"
        accessibilityLabel={[presentation.accessibilityLabel, nextSend].filter(Boolean).join(" ")}
        onPress={() => setDetailsOpen(true)}
        className="min-h-11 min-w-11 max-w-[48%] shrink-0 flex-row items-center justify-center gap-1 self-end px-1 active:opacity-60 android:min-h-12 android:min-w-12 android:max-w-48 android:self-center"
      >
        {props.showRing ? (
          <ThreadContextMeterRing
            fill={presentation.fill}
            critical={presentation.critical}
            unknown={props.snapshot.usedPercentage === null}
          />
        ) : null}
        {nextSend ? (
          <Text numberOfLines={1} className="shrink text-xs font-t3-medium text-foreground-muted">
            {nextSend}
          </Text>
        ) : null}
      </Pressable>
      {detailsOpen ? (
        <ContextDetailSheet
          {...props}
          presentation={presentation}
          onClose={() => setDetailsOpen(false)}
        />
      ) : null}
    </>
  );
});
