import {
  DEFAULT_MANAGED_TUNNEL_LIMIT,
  type RelayT3ChatLinkResponse,
  T3CHAT_PLAN_TUNNEL_LIMITS,
} from "@t3tools/contracts/relay";

export type ManagedTunnelUpgrade = "link" | "pro" | "premier" | null;

export function managedTunnelCap(t3Chat: RelayT3ChatLinkResponse): {
  readonly limit: number;
  readonly upgrade: ManagedTunnelUpgrade;
} {
  if (t3Chat.maxTunnelsOverride !== undefined)
    return { limit: t3Chat.maxTunnelsOverride, upgrade: null };
  if (!t3Chat.available) return { limit: DEFAULT_MANAGED_TUNNEL_LIMIT, upgrade: null };
  switch (t3Chat.link?.plan) {
    case "premier":
      return { limit: T3CHAT_PLAN_TUNNEL_LIMITS.premier, upgrade: null };
    case "pro":
      return { limit: T3CHAT_PLAN_TUNNEL_LIMITS.pro, upgrade: "premier" };
    case "free":
      return { limit: DEFAULT_MANAGED_TUNNEL_LIMIT, upgrade: "pro" };
    case undefined:
      return { limit: DEFAULT_MANAGED_TUNNEL_LIMIT, upgrade: "link" };
  }
}
