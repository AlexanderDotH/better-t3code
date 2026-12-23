import type { OrchestrationV2Actor, ScheduledTaskId } from "@t3tools/contracts";
import { msg } from "gt-i18n";

const DEEP_PLAN_CONTINUATION_ID = /^deep-plan:[^:]+:continue:/;

export const betterT3UserMessagePresentation =
  <
    Message extends {
      readonly id?: string;
      readonly role: string;
      readonly createdBy?: OrchestrationV2Actor;
    },
    Presentation extends {
      readonly text: string;
      readonly attribution: string | null;
      readonly scheduledTaskId: ScheduledTaskId | undefined;
    },
  >(
    present: (message: Message) => Presentation,
  ) =>
  (message: Message, labels?: { readonly deepPlanContinuation?: string }): Presentation => {
    const presentation = present(message);
    // The prompt tells the agent how to resume; people only need to know that it did.
    if (
      message.role === "user" &&
      message.createdBy === "agent" &&
      DEEP_PLAN_CONTINUATION_ID.test(message.id ?? "")
    ) {
      return {
        ...presentation,
        text: labels?.deepPlanContinuation ?? msg("Continuing the Deep Plan"),
        attribution: "t3code",
        scheduledTaskId: undefined,
      };
    }
    return presentation;
  };
