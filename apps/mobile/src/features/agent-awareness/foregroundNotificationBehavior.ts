import type { Notification, NotificationBehavior } from "expo-notifications";

import { extractAgentNotificationDeepLink } from "./notificationPayload";

const SHOW: NotificationBehavior = {
  shouldShowBanner: true,
  shouldShowList: true,
  shouldPlaySound: true,
  shouldSetBadge: false,
};

const SUPPRESS: NotificationBehavior = {
  shouldShowBanner: false,
  shouldShowList: false,
  shouldPlaySound: false,
  shouldSetBadge: false,
};

/** `bannerShown`: the in-app banner already announced this thread, so the system copy stays quiet. */
export function foregroundNotificationBehavior(
  notification: Notification,
  deepLinkOnScreen: string | null,
  bannerShown = false,
): NotificationBehavior {
  const target = extractAgentNotificationDeepLink({ notification });
  if (bannerShown || (target !== null && target === deepLinkOnScreen)) {
    return SUPPRESS;
  }
  return SHOW;
}
