import type { PermissionRuleset } from "@opencode-ai/sdk/v2";
import type { Permission } from "@opencode/client/effect";
import type { ProviderAdapterV2RuntimePolicy } from "@t3tools/provider-core/server/ProviderAdapter";

export type BetterT3TurnPolicy = Pick<
  ProviderAdapterV2RuntimePolicy,
  "interactionMode" | "commandExecutionPolicy"
>;

const READING_TOOLS = ["read", "glob", "grep", "list"];

export const isBetterT3ReadOnly = (policy: BetterT3TurnPolicy) =>
  policy.interactionMode === "chat" || policy.commandExecutionPolicy === "deny";

/** Undefined leaves the thread's access mode in charge. Fetch agents get no web tools either. */
export function betterT3ReadOnlyRules(policy: BetterT3TurnPolicy): PermissionRuleset | undefined {
  if (!isBetterT3ReadOnly(policy)) return undefined;
  const tools =
    policy.commandExecutionPolicy === "deny"
      ? READING_TOOLS
      : [...READING_TOOLS, "websearch", "webfetch"];
  return [
    { permission: "*", pattern: "*", action: "deny" },
    ...tools.map((permission) => ({ permission, pattern: "*", action: "allow" as const })),
  ];
}

type Rules = ReadonlyArray<Permission.Rule>;

const rule = (action: string, effect: Permission.Rule["effect"]): Permission.Rule => ({
  action,
  resource: "*",
  effect,
});

/** OpenCode 2 rules: a read-only turn keeps the reading tools and, in Chat, T3's own server. */
export const betterT3SessionRules =
  <
    Policy extends BetterT3TurnPolicy,
    Tools extends { readonly staleMcpServers: ReadonlyArray<string> },
  >(
    upstreamRules: (
      policy: Policy,
      paths: Rules,
      grants: Rules,
      mcpServerName: string | null,
      userTools: Tools,
    ) => Rules,
    mcpRules: (
      mcpServerName: string | null,
      userMcpServers: ReadonlyArray<string>,
      staleUserMcpServers: ReadonlyArray<string>,
    ) => Rules,
  ): typeof upstreamRules =>
  (policy, paths, grants, mcpServerName, userTools) =>
    isBetterT3ReadOnly(policy)
      ? [
          rule("*", "deny"),
          ...READING_TOOLS.map((action) => rule(action, "allow")),
          ...(policy.commandExecutionPolicy === "deny"
            ? []
            : mcpRules(mcpServerName, [], userTools.staleMcpServers)),
        ]
      : upstreamRules(policy, paths, grants, mcpServerName, userTools);
