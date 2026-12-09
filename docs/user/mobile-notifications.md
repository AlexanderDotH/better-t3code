# Mobile notifications

Get push alerts, Live Activities, and home-screen widgets on iOS and Android when agents finish, fail, or need your approval or input.

## Prerequisites

- Sign in to **T3 Connect** on both your phone and host machine (direct/Tailscale connections alone do not deliver background push notifications).
- Enable **Publish agent activity** in **Settings → Sharing & access** on the host.
- Enable **Device Notifications** in **Settings → Notifications** on mobile (Android requires Android 7.0+ and Google Play services).

## Live updates and widgets

- **Live progress**: Enable **Live Activity Updates** (iOS), **Agent Live Updates** (Android 16+, check **Live Update Settings** if missing), or **Ongoing Agent Activity** (older Android). Finished results stay visible for up to 15 minutes.
- **Silent live updates (Android 8+)**: Keep **Ongoing agent activity** on and disable **Agent alerts** in Android system notification settings.
- **iOS widget**: Add the **Agent Activity** widget to your Home Screen or Lock Screen (refreshes when you open T3; marks unfinished work stale after 10 minutes).

## Notes

- The app mutes alerts for the thread currently open. A different thread can still notify, or show a banner if **In-app notifications** is enabled in **Settings → Notifications**. Viewing a thread on another device does not silence the phone.
- Android can deliver alerts over a direct or Tailscale route with **Background connection** in **Settings → Notifications**. This mode keeps a permanent notification and uses more battery. It is separate from T3 Connect push notifications.
- Force-stopping T3 Code in Android system Settings pauses push delivery until you reopen the app.
