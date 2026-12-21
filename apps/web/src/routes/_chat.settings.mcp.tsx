import { EnvironmentId } from "@t3tools/contracts";
import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/_chat/settings/mcp")({
  validateSearch: (input: Record<string, unknown>): { tab?: "skills" } =>
    input.tab === "skills" ? { tab: "skills" } : {},
  beforeLoad: ({ search: { tab, ...scope } }) => {
    throw redirect({
      to: "/settings/better-t3",
      search: {
        ...scope,
        category: "integrations",
        tab,
        ...(scope.machine ? { environment: EnvironmentId.make(scope.machine) } : {}),
      },
      hash: "better-t3-mcp-workspace",
      replace: true,
    });
  },
});
