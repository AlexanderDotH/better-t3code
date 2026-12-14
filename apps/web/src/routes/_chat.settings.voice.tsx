import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/_chat/settings/voice")({
  beforeLoad: ({ search }) => {
    throw redirect({
      to: "/settings/better-t3",
      search: { ...search, category: "voice" },
      hash: true,
      replace: true,
    });
  },
});
