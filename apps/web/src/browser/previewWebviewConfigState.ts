import { useAtomValue } from "@effect/atom-react";
import type {
  DesktopPreviewBridge,
  DesktopPreviewWebviewConfig,
  EnvironmentId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { AsyncResult, Atom } from "effect/reactivity";

import { previewBridge } from "~/components/preview/previewBridge";
import { environmentCatalog } from "~/connection/catalog";

import { tunnelsEnvironmentLoopback } from "./browserTargetResolver";

const PREVIEW_CONFIG_STALE_TIME_MS = 5 * 60_000;
const PREVIEW_CONFIG_IDLE_TTL_MS = 10 * 60_000;

export class PreviewWebviewBridgeUnavailableError extends Schema.TaggedError<PreviewWebviewBridgeUnavailableError>()(
  "PreviewWebviewBridgeUnavailableError",
  { environmentId: Schema.String },
) {
  override get message(): string {
    return `Desktop preview configuration is unavailable for environment "${this.environmentId}".`;
  }
}

export class PreviewWebviewConfigLoadError extends Schema.TaggedError<PreviewWebviewConfigLoadError>()(
  "PreviewWebviewConfigLoadError",
  {
    environmentId: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Failed to load desktop preview configuration for environment "${this.environmentId}".`;
  }
}

export const PreviewWebviewConfigError = Schema.Union([
  PreviewWebviewBridgeUnavailableError,
  PreviewWebviewConfigLoadError,
]);
export type PreviewWebviewConfigError = typeof PreviewWebviewConfigError.Type;

type PreviewConfigBridge = Pick<DesktopPreviewBridge, "getPreviewConfig">;

const loadPreviewWebviewConfig = (
  environmentId: EnvironmentId,
  profileId: string | undefined,
  tunnelLoopback: boolean,
  documentTabId: string | undefined,
  bridge: PreviewConfigBridge | null = previewBridge,
): Effect.Effect<DesktopPreviewWebviewConfig, PreviewWebviewConfigError> => {
  if (bridge === null) {
    return Effect.fail(new PreviewWebviewBridgeUnavailableError({ environmentId }));
  }

  return Effect.tryPromise({
    try: () =>
      documentTabId === undefined
        ? bridge.getPreviewConfig(environmentId, profileId, tunnelLoopback)
        : bridge.getPreviewConfig(environmentId, profileId, tunnelLoopback, documentTabId),
    catch: (cause) => new PreviewWebviewConfigLoadError({ environmentId, cause }),
  });
};

const previewWebviewConfigAtom = Atom.family((key: string) => {
  const [environmentId, profileId, documentTabId] = JSON.parse(key) as [
    EnvironmentId,
    string | null,
    string | null,
  ];
  // The catalog knows the target before the environment connects, and a change re-routes the partition.
  return Atom.make((get) =>
    loadPreviewWebviewConfig(
      environmentId,
      profileId ?? undefined,
      tunnelsEnvironmentLoopback(
        get(environmentCatalog.catalogValueAtom).entries.get(environmentId)?.target,
      ),
      documentTabId ?? undefined,
    ),
  ).pipe(
    Atom.swr({
      staleTime: PREVIEW_CONFIG_STALE_TIME_MS,
      revalidateOnMount: true,
    }),
    Atom.setIdleTTL(PREVIEW_CONFIG_IDLE_TTL_MS),
    Atom.withLabel(`preview:webview-config:${key}`),
  );
});

export function usePreviewWebviewConfig(
  environmentId: EnvironmentId,
  profileId?: string,
  documentTabId?: string,
): DesktopPreviewWebviewConfig | null {
  const key = JSON.stringify([environmentId, profileId ?? null, documentTabId ?? null]);
  const result = useAtomValue(previewWebviewConfigAtom(key));
  return AsyncResult.getOrElse(result, () => null);
}
