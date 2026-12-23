import { msg } from "gt-react-native";
import { m, type MessageResolver } from "../../betterT3/messages";
import type {
  EnvironmentConnectionPresentation,
  EnvironmentConnectionRetry,
} from "@t3tools/client-runtime/connection";

export type ConnectionNoticePresentation = Pick<
  EnvironmentConnectionPresentation,
  "phase" | "error"
> &
  Partial<Pick<EnvironmentConnectionPresentation, "failure" | "retry">>;

export function connectionNoticeDetail(
  connection: ConnectionNoticePresentation,
  resourceName: string,
  now = Date.now(),
  resolve: MessageResolver = m,
): string {
  if (connection.retry?.mode === "automatic") {
    const timing =
      connection.retry.at === null
        ? "The app is retrying automatically."
        : `The app will retry automatically in ${Math.max(
            1,
            Math.ceil((connection.retry.at - now) / 1_000),
          )}s.`;
    return connection.failure ? `${timing} ${connection.failure.detail}` : timing;
  }
  if (connection.retry?.mode === "manual" && connection.failure) {
    switch (connection.failure.reason) {
      case "authentication":
        return resolve(
          msg`Open Environments to sign in or pair again before loading the ${{ resource: resourceName }}. ${{ detail: connection.failure.detail }}`,
        );
      case "configuration":
        return resolve(
          msg`Open Environments and check the saved connection before loading the ${{ resource: resourceName }}. ${{ detail: connection.failure.detail }}`,
        );
      case "permission":
      case "unsupported":
        return resolve(
          msg`This connection needs attention before the ${{ resource: resourceName }} can load. ${{ detail: connection.failure.detail }}`,
        );
      default:
        return connection.failure.detail;
    }
  }
  if (connection.error) {
    return resolve(
      msg`Reconnect the environment to load the ${{ resource: resourceName }}. ${{ error: connection.error }}`,
    );
  }

  switch (connection.phase) {
    case "offline":
      return resolve(
        msg`Cached data remains available, and offline task submissions stay queued. The ${{ resource: resourceName }} will load when your connection returns.`,
      );
    case "connecting":
    case "reconnecting":
      return resolve(
        msg`The ${{ resource: resourceName }} will load as soon as the environment is ready.`,
      );
    case "available":
    case "error":
      return resolve(msg`Reconnect the environment to load the ${{ resource: resourceName }}.`);
    case "unsupported":
      return (
        connection.error ??
        resolve(msg`Update this client before loading the ${{ resource: resourceName }}.`)
      );
    case "connected":
      return "";
  }
}

export function connectionNoticeSupportsRetryNow(connection: {
  readonly phase: EnvironmentConnectionPresentation["phase"];
  readonly retry?: EnvironmentConnectionRetry;
}): boolean {
  if (
    connection.phase === "offline" ||
    connection.phase === "connected" ||
    connection.phase === "unsupported"
  )
    return false;
  if (connection.retry?.mode === "automatic") return connection.retry.at !== null;
  if (connection.retry?.mode === "manual") return false;
  return connection.phase !== "connecting" && connection.phase !== "reconnecting";
}
