export function mobileNotificationDelivery(input: {
  readonly foreground: boolean;
  readonly onScreen: boolean;
  readonly inAppEnabled: boolean;
  readonly cloudPush: boolean;
  readonly suppressed: boolean;
}) {
  if (input.suppressed || (input.foreground && input.onScreen))
    return { toast: false, local: false };
  const toast = input.foreground && input.inAppEnabled;
  // A thread finishing while another one is open is announced like a background one;
  // the in-app banner replaces it when enabled, and T3 Connect delivers its own push.
  return { toast, local: !toast && !input.cloudPush };
}

export function mobileNotificationBadgeCount(
  states: readonly {
    readonly key: string;
    readonly attention: boolean;
    readonly unread: boolean;
    readonly hidden: boolean;
  }[],
  onScreen: string | null,
) {
  return new Set(
    states
      .filter(
        (state) => !state.hidden && state.key !== onScreen && (state.attention || state.unread),
      )
      .map((state) => state.key),
  ).size;
}
