import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/_chat/settings/skills")({
  beforeLoad: ({ search }) => {
    throw redirect({ to: "/settings/mcp", search: { ...search, tab: "skills" }, replace: true });
  },
});
