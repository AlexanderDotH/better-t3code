import { useNavigate } from "@tanstack/react-router";

import type { ComposerThreadTarget } from "../composerDraftStore";
import { buildDraftThreadRouteParams, buildThreadRouteParams } from "../threadRoutes";
import { useStableCallback } from "./useStableCallback";

export function useOpenComposerChat() {
  const navigate = useNavigate();
  return useStableCallback((chat: ComposerThreadTarget) => {
    void (typeof chat === "string"
      ? navigate({ to: "/draft/$draftId", params: buildDraftThreadRouteParams(chat) })
      : navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(chat) }));
  });
}
