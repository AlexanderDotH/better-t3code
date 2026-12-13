import * as Notifications from "expo-notifications";
import { AppState } from "react-native";

import { whenRootNavigationReady } from "../../lib/rootNavigation";
import { consumeAndroidLaunchIntent } from "../../native/androidLaunchIntent";
import { setAndroidThreadOnScreen } from "./androidNotifications";
import { installAndroidBackgroundConnection } from "./backgroundConnection";
import { foregroundNotificationBehavior } from "./foregroundNotificationBehavior";
import {
  extractAgentNotificationDeepLink,
  routeAgentNotificationResponseOnce,
  threadDeepLinkOnScreen,
} from "./notificationPayload";
import { consumeLastAgentNotificationResponse } from "./notificationResponseConsumer";
import {
  installLocalThreadNotifications,
  locallyObservesNotificationPath,
  setLocalNotificationPath,
} from "./localThreadNotifications";
import { MOBILE_CLIENT_PREFERENCE_DEFAULTS } from "../../persistence/mobile-preferences";
import { appAtomRegistry } from "../../state/atom-registry";
import { mobilePreferencesAtom } from "../../state/preferences";
import { AsyncResult } from "effect/reactivity";

let deepLinkOnScreen: string | null = null;

/** Called with the workspace pathname on every root navigation state change. */
export function setAgentNotificationPathname(pathname: string): void {
  deepLinkOnScreen = threadDeepLinkOnScreen(pathname);
  setLocalNotificationPath(deepLinkOnScreen);
  setAndroidThreadOnScreen(deepLinkOnScreen);
}

/**
 * App-lifetime notification routing: foreground presentation suppresses the
 * thread already on screen, and taps (including the cold-start tap) open the
 * notification's deep link through `navigate`.
 */
export function installAgentNotificationNavigation(navigate: (href: string) => void): () => void {
  let disposed = false;
  const handledResponseIds = new Set<string>();
  const stopLocalNotifications = installLocalThreadNotifications(navigate);
  const stopBackgroundConnection = installAndroidBackgroundConnection();
  Notifications.setNotificationHandler({
    handleNotification: (notification) => {
      if (AppState.currentState !== "active")
        return Promise.resolve(foregroundNotificationBehavior(notification, null));
      const preferences = AsyncResult.getOrElse(
        appAtomRegistry.get(mobilePreferencesAtom),
        () => null,
      );
      // Our own live-connection alerts were already weighed against the in-app banner.
      const ownAlert = notification.request.content.data?.source === "live-connection";
      const bannerShown =
        !ownAlert &&
        locallyObservesNotificationPath(extractAgentNotificationDeepLink({ notification })) &&
        (preferences?.inAppNotificationsEnabled ??
          MOBILE_CLIENT_PREFERENCE_DEFAULTS.inAppNotificationsEnabled);
      return Promise.resolve(
        foregroundNotificationBehavior(notification, deepLinkOnScreen, bannerShown),
      );
    },
  });

  const handleResponse = (response: Notifications.NotificationResponse): void => {
    routeAgentNotificationResponseOnce({ handledResponseIds, response, navigate });
  };
  const subscription = Notifications.addNotificationResponseReceivedListener(handleResponse);
  void consumeLastAgentNotificationResponse({
    getLastResponse: () => Notifications.getLastNotificationResponseAsync(),
    clearLastResponse: async () => {
      await Notifications.clearLastNotificationResponseAsync();
      if (disposed) return;
      // Wait for root navigation readiness so Android's ReactContext has an attached currentActivity.
      whenRootNavigationReady(() => {
        if (disposed) return;
        void consumeAndroidLaunchIntent("notification").catch((error: unknown) => {
          console.warn("[notifications] failed to consume launch notification intent", error);
        });
      });
    },
    handleResponse,
  });

  return () => {
    disposed = true;
    stopBackgroundConnection();
    stopLocalNotifications();
    subscription.remove();
    Notifications.setNotificationHandler(null);
  };
}
