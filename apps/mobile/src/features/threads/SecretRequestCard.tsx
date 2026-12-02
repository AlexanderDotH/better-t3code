import { pipe } from "effect/Function";
import {
  SECRET_REQUEST_APPROVAL_PROMPT,
  SECRET_REQUEST_DEFAULT_PLACEHOLDER,
  secretRequestAnswerInput,
  secretRequestDisplay,
  secretRequestFailureMessage,
  secretRequestPrivacyNote,
  type SecretRequestItem,
  type SecretRequestReply,
} from "@t3tools/client-runtime/secret-request";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type {
  EnvironmentId,
  OrchestrationV2ProjectedTurnItem,
  OrchestrationV2SecretRequestConfirm,
} from "@t3tools/contracts";
import { useRef, useState } from "react";
import { View, type ColorValue } from "react-native";

import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text, AppTextInput as TextInput } from "../../components/ui/AppText";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../../components/ui/Button";
import { useMobileInterfaceTranslator } from "../../localization/useMobileInterfaceTranslator";

const LOCK_SYMBOL: AppSymbolName = { ios: "lock", android: "lock" };
const PRIVATE_SYMBOL: AppSymbolName = { ios: "checkmark.shield", android: "lock" };

export function SecretRequestCard(props: {
  readonly environmentId: EnvironmentId;
  readonly projectedItem: OrchestrationV2ProjectedTurnItem;
  readonly iconColor: ColorValue;
}) {
  const { item, visibility } = props.projectedItem;
  if (item.type !== "secret_request") return null;
  const display = secretRequestDisplay(item, visibility);
  if (display.kind === "pending") {
    return item.confirm === undefined ? (
      <PendingSecretRequestForm
        environmentId={props.environmentId}
        item={item}
        iconColor={props.iconColor}
      />
    ) : (
      <PendingApprovalForm
        environmentId={props.environmentId}
        item={item}
        confirm={item.confirm}
        iconColor={props.iconColor}
      />
    );
  }
  const icon: AppSymbolName =
    display.kind === "pending-elsewhere"
      ? LOCK_SYMBOL
      : display.outcome === "saved"
        ? "checkmark"
        : "minus";
  return (
    <View className="mb-3 min-h-9 flex-row items-center gap-2 px-1">
      <SymbolView name={icon} size={13} tintColor={props.iconColor} type="monochrome" />
      <Text className="flex-1 font-sans text-sm text-foreground-muted" numberOfLines={2}>
        {item.label} · {display.label}
      </Text>
    </View>
  );
}

/** `send` resolves true once the server recorded the reply. */
function useSecretRequestReply(environmentId: EnvironmentId, item: SecretRequestItem) {
  const answer = useAtomCommand(serverEnvironment.answerSecretRequest, {
    label: "answer secret request",
    // The failure cause holds the request; keep it out of the console.
    reportFailure: false,
    reportDefect: false,
  });
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Submit then a tap can both run before a re-render; this guard is synchronous.
  const inFlight = useRef(false);

  const send = async (reply: SecretRequestReply) => {
    const input = secretRequestAnswerInput(item, reply);
    if (input === null || inFlight.current) return false;
    inFlight.current = true;
    setSubmitting(true);
    setError(null);
    const result = await answer({ environmentId, input }).finally(() => {
      inFlight.current = false;
      setSubmitting(false);
    });
    if (result._tag === "Success") return true;
    if (!isAtomCommandInterrupted(result)) {
      pipe(squashAtomCommandFailure(result), secretRequestFailureMessage, setError);
    }
    return false;
  };
  return { send, submitting, error };
}

function ReplyError(props: { readonly error: string | null }) {
  return props.error !== null ? (
    <Text
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      className="font-sans text-sm text-danger-foreground"
    >
      {props.error}
    </Text>
  ) : null;
}

function PendingSecretRequestForm(props: {
  readonly environmentId: EnvironmentId;
  readonly item: SecretRequestItem;
  readonly iconColor: ColorValue;
}) {
  const translator = useMobileInterfaceTranslator();
  const { item } = props;
  const { send, submitting, error } = useSecretRequestReply(props.environmentId, item);
  const [secret, setSecret] = useState("");
  const save = async () => {
    if (await send({ type: "save", secret })) setSecret("");
  };

  return (
    <View className="mb-3 gap-3 rounded-[20px] border border-border bg-card-alt p-4">
      <View className="gap-1">
        <Text className="font-t3-bold text-base text-foreground">{item.label}</Text>
        {item.reason.trim() ? (
          <Text className="font-sans text-sm leading-5 text-foreground-muted" selectable>
            {item.reason}
          </Text>
        ) : null}
      </View>
      <TextInput
        accessibilityLabel={item.label}
        placeholder={item.placeholder ?? SECRET_REQUEST_DEFAULT_PLACEHOLDER}
        value={secret}
        onChangeText={setSecret}
        editable={!submitting}
        secureTextEntry
        autoCorrect={false}
        autoCapitalize="none"
        autoComplete="off"
        textContentType="none"
        importantForAutofill="no"
        spellCheck={false}
        returnKeyType="done"
        onSubmitEditing={() => void save()}
      />
      <ReplyError error={error} />
      <Button
        label={translator.message("mobile.ui.saveSecurely")}
        tone="primary"
        fullWidth
        disabled={submitting || secret.trim().length === 0}
        onPress={() => void save()}
      />
      <PrivacyFooter
        item={item}
        iconColor={props.iconColor}
        disabled={submitting}
        onDecline={() => void send({ type: "decline" })}
      />
    </View>
  );
}

function PendingApprovalForm(props: {
  readonly environmentId: EnvironmentId;
  readonly item: SecretRequestItem;
  readonly confirm: OrchestrationV2SecretRequestConfirm;
  readonly iconColor: ColorValue;
}) {
  const translator = useMobileInterfaceTranslator();
  const { item } = props;
  const { send, submitting, error } = useSecretRequestReply(props.environmentId, item);

  return (
    <View className="mb-3 gap-3 rounded-[20px] border border-border bg-card-alt p-4">
      <View className="gap-1">
        <Text className="font-t3-bold text-base text-foreground">{item.label}</Text>
        {item.reason.trim() ? (
          <Text className="font-sans text-sm leading-5 text-foreground-muted" selectable>
            {item.reason}
          </Text>
        ) : null}
      </View>
      {props.confirm.lines.length > 0 ? (
        <View className="gap-1">
          {props.confirm.lines.map((line, index) => (
            // oxlint-disable-next-line react/no-array-index-key -- the server fixes the lines when it asks; they may repeat
            <Text key={index} className="font-sans text-sm leading-5 text-foreground" selectable>
              {`\u2022 ${line}`}
            </Text>
          ))}
        </View>
      ) : null}
      <Text className="font-sans text-sm text-foreground-muted">
        {SECRET_REQUEST_APPROVAL_PROMPT}
      </Text>
      <ReplyError error={error} />
      <Button
        label={translator.message("chat.approval.approve")}
        tone="primary"
        fullWidth
        disabled={submitting}
        onPress={() => void send({ type: "approve" })}
      />
      <PrivacyFooter
        item={item}
        iconColor={props.iconColor}
        disabled={submitting}
        onDecline={() => void send({ type: "decline" })}
      />
    </View>
  );
}

function PrivacyFooter(props: {
  readonly item: SecretRequestItem;
  readonly iconColor: ColorValue;
  readonly disabled: boolean;
  readonly onDecline: () => void;
}) {
  const translator = useMobileInterfaceTranslator();
  return (
    <View className="flex-row items-center justify-between gap-2">
      <View className="flex-1 flex-row items-center gap-1.5">
        <SymbolView name={PRIVATE_SYMBOL} size={13} tintColor={props.iconColor} type="monochrome" />
        <Text className="flex-1 font-sans text-xs text-foreground-muted">
          {secretRequestPrivacyNote(props.item)}
        </Text>
      </View>
      <Button
        label={translator.message("mobile.thread.decline")}
        tone="text"
        disabled={props.disabled}
        onPress={props.onDecline}
      />
    </View>
  );
}
