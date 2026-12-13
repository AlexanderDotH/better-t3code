import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";

import * as Electron from "electron";

export interface DesktopMediaPermissionsInput {
  readonly applicationUrl: string;
  readonly platform: NodeJS.Platform;
}

interface DesktopAudioPermissionRequest {
  readonly applicationUrl: string;
  readonly isMainFrame: boolean;
  readonly mediaTypes: ReadonlyArray<"audio" | "video"> | undefined;
  readonly requestingUrl: string | undefined;
}

function isSameDesktopLocation(applicationUrl: string, candidateUrl: string | undefined): boolean {
  if (candidateUrl === undefined) return false;
  try {
    const application = new URL(applicationUrl);
    const candidate = new URL(candidateUrl);
    return (
      application.protocol === candidate.protocol &&
      application.hostname === candidate.hostname &&
      application.port === candidate.port
    );
  } catch {
    return false;
  }
}

export function isDesktopAudioPermissionRequest(input: DesktopAudioPermissionRequest): boolean {
  return (
    input.isMainFrame &&
    input.mediaTypes?.length === 1 &&
    input.mediaTypes[0] === "audio" &&
    isSameDesktopLocation(input.applicationUrl, input.requestingUrl)
  );
}

export class ElectronMediaPermissions extends Context.Service<
  ElectronMediaPermissions,
  {
    readonly configure: (
      input: DesktopMediaPermissionsInput,
    ) => Effect.Effect<void, never, Scope.Scope>;
  }
>()("@t3tools/desktop/electron/ElectronMediaPermissions") {}

/** @public */
export const make = ElectronMediaPermissions.of({
  configure: Effect.fn("ElectronMediaPermissions.configure")((input) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const browserSession = Electron.session.defaultSession;

        const approved = new WeakSet<Electron.WebContents>();
        browserSession.setPermissionCheckHandler(
          (webContents, permission, requestingOrigin, details) => {
            if (permission !== "media") return permission !== "openExternal";
            // Chromium checks permission again when enumerating devices after capture stops.
            // A check must never show a prompt or grant a preview frame access.
            if (
              !webContents ||
              webContents !== Electron.BrowserWindow.getFocusedWindow()?.webContents ||
              !details?.isMainFrame ||
              details.mediaType !== "audio" ||
              !isSameDesktopLocation(input.applicationUrl, requestingOrigin) ||
              (details.requestingUrl &&
                !isSameDesktopLocation(input.applicationUrl, details.requestingUrl))
            )
              return false;
            return input.platform === "darwin"
              ? Electron.systemPreferences.getMediaAccessStatus("microphone") === "granted"
              : approved.has(webContents);
          },
        );
        browserSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
          if (permission !== "media") {
            callback(permission !== "openExternal");
            return;
          }
          const mediaDetails = details as Electron.MediaAccessPermissionRequest;
          const allowed =
            webContents === Electron.BrowserWindow.getFocusedWindow()?.webContents &&
            isDesktopAudioPermissionRequest({
              applicationUrl: input.applicationUrl,
              isMainFrame: mediaDetails.isMainFrame,
              mediaTypes: mediaDetails.mediaTypes,
              requestingUrl: mediaDetails.requestingUrl,
            });

          if (!allowed) {
            callback(false);
            return;
          }
          if (input.platform !== "darwin") {
            approved.add(webContents);
            callback(true);
            return;
          }

          const status = Electron.systemPreferences.getMediaAccessStatus("microphone");
          if (status !== "not-determined") {
            callback(status === "granted");
            return;
          }
          void Electron.systemPreferences.askForMediaAccess("microphone").then(
            (granted) => callback(granted),
            () => callback(false),
          );
        });
      }),
      () =>
        Effect.sync(() => {
          const browserSession = Electron.session.defaultSession;
          browserSession.setPermissionCheckHandler(null);
          browserSession.setPermissionRequestHandler(null);
        }),
    ).pipe(Effect.asVoid),
  ),
});

export const layer = Layer.succeed(ElectronMediaPermissions, make);
