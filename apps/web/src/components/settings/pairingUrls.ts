import { isLocalLoopbackHost } from "@t3tools/shared/hostClassification";
import { setPairingTokenOnUrl } from "@t3tools/shared/remote";
import { buildHostedPairingUrl, isHostedStaticApp } from "../../hostedPairing";

export function resolveCurrentOriginPairingUrl(pageUrl: URL, credential: string): string | null {
  if (
    (pageUrl.protocol !== "http:" && pageUrl.protocol !== "https:") ||
    isLocalLoopbackHost(pageUrl.hostname) ||
    pageUrl.username ||
    pageUrl.password ||
    isHostedStaticApp(pageUrl)
  ) {
    return null;
  }
  return resolveDesktopPairingUrl(pageUrl.origin, credential);
}

export function resolveDesktopPairingUrl(endpointUrl: string, credential: string): string {
  const url = new URL(endpointUrl);
  url.pathname = "/pair";
  return setPairingTokenOnUrl(url, credential).toString();
}

export function resolveHostedPairingUrl(endpointUrl: string, credential: string): string | null {
  const url = new URL(endpointUrl);
  if (url.protocol !== "https:") {
    return null;
  }

  return buildHostedPairingUrl({
    host: endpointUrl,
    token: credential,
  });
}
