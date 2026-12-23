import { Button } from "../../components/ui/button";
import { type EnvironmentId } from "@t3tools/contracts";
import { type OrchestrationV2SecretRequestConfirm } from "@t3tools/contracts";
import { type SecretRequestItem } from "@t3tools/client-runtime/secret-request";
import { type SecretRequestReply } from "@t3tools/client-runtime/secret-request";
import { ShieldCheckIcon } from "lucide-react";
import { T } from "gt-react";
import { isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";
import { pipe } from "effect/Function";
import { secretRequestAnswerInput } from "@t3tools/client-runtime/secret-request";
import { secretRequestFailureMessage } from "@t3tools/client-runtime/secret-request";
import { secretRequestPrivacyNote } from "@t3tools/client-runtime/secret-request";
import { serverEnvironment } from "../../state/server";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { useAtomCommand } from "../../state/use-atom-command";
import { useId } from "react";
import { useMessages } from "gt-react";
import { useRef } from "react";
import { useState } from "react";
export function PendingApprovalForm(props: {
  readonly environmentId: EnvironmentId;
  readonly item: SecretRequestItem;
  readonly confirm: OrchestrationV2SecretRequestConfirm;
}) {
  const { item } = props;
  const messages = useMessages();
  const errorId = useId();
  const privacyId = useId();
  const { send, submitting, error } = useSecretRequestReply(props.environmentId, item);

  return (
    <div
      data-v2-item-type={item.type}
      className="flex min-w-0 flex-col gap-3 rounded-xl border border-border/60 bg-card p-4"
    >
      <div className="flex min-w-0 flex-col gap-1">
        <p className="text-sm font-medium text-foreground">{item.label}</p>
        {item.reason.trim() ? (
          <p className="text-sm wrap-anywhere text-muted-foreground">{item.reason}</p>
        ) : null}
      </div>
      {props.confirm.lines.length > 0 ? (
        <ul className="flex min-w-0 list-disc flex-col gap-1 pl-5 text-sm wrap-anywhere text-foreground">
          {props.confirm.lines.map((line, index) => (
            // oxlint-disable-next-line react/no-array-index-key -- the server fixes the lines when it asks; they may repeat
            <li key={index}>{line}</li>
          ))}
        </ul>
      ) : null}
      <div className="flex min-w-0 items-center justify-between gap-2">
        <p className="min-w-0 text-sm text-muted-foreground">
          <T>Approve this change?</T>
        </p>
        <Button
          type="button"
          disabled={submitting}
          aria-describedby={error !== null ? `${privacyId} ${errorId}` : privacyId}
          onClick={() => void send({ type: "approve" })}
        >
          <T>Approve</T>
        </Button>
      </div>
      {error !== null ? (
        <p id={errorId} role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
      <div className="flex min-w-0 items-center justify-between gap-2">
        <p
          id={privacyId}
          className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground"
        >
          <ShieldCheckIcon className="size-3.5 shrink-0" aria-hidden />
          {secretRequestPrivacyNote(item, messages)}
        </p>
        <Button
          type="button"
          size="xs"
          variant="ghost-muted"
          disabled={submitting}
          onClick={() => void send({ type: "decline" })}
        >
          <T>Decline</T>
        </Button>
      </div>
    </div>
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
  // Enter and click can both submit before a render.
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
