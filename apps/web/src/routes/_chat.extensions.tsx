import { createFileRoute } from "@tanstack/react-router";
import { ExtensionsPage } from "../components/extensions/ExtensionsPage";

export const Route = createFileRoute("/_chat/extensions")({
  component: ExtensionsPage,
  validateSearch: (
    source: Record<string, unknown>,
  ): { environment?: string; thread?: string; view?: string } => ({
    ...(typeof source.environment === "string" ? { environment: source.environment } : {}),
    ...(typeof source.thread === "string" && typeof source.view === "string" && source.environment
      ? { thread: source.thread, view: source.view }
      : {}),
  }),
});
