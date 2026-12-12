import type { ReactNode } from "react";
import { ButtonAppearanceContext } from "../ui/button";

export type ChatStatusTone = "neutral" | "info" | "success" | "warning" | "error";

/** Tool rows show their status as a `ChatStatusDot`; only failures still tint. */
export function quietChatTone(tone: ChatStatusTone): ChatStatusTone {
  return tone === "error" ? tone : "neutral";
}

/** Better T3 status bubble around existing status content; other presentations render it bare. */
export function ChatStatusSurface({
  enabled,
  children,
  tone = "neutral",
  compact = false,
  quiet = false,
}: {
  enabled: boolean;
  children: ReactNode;
  tone?: ChatStatusTone | undefined;
  compact?: boolean;
  /** Tints only failures; an untinted surface sits a step deeper. */
  quiet?: boolean;
}) {
  if (!enabled) return children;
  return (
    <ButtonAppearanceContext value="soft">
      <div
        className="better-chat-bubble better-chat-status"
        data-chat-tone={quiet ? quietChatTone(tone) : tone}
        data-chat-quiet={quiet || undefined}
        data-chat-compact={compact}
      >
        {children}
      </div>
    </ButtonAppearanceContext>
  );
}

/** Decorative: the row's label already announces a failure. */
export function ChatStatusDot({ tone }: { tone: ChatStatusTone }) {
  return <span aria-hidden className="better-chat-status-dot" data-chat-tone={tone} />;
}
