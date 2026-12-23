import type {
  CodexSettings,
  ProviderInstanceId,
  ServerProvider,
  ServerProviderUsageLimits,
} from "@t3tools/contracts";
import { ProviderDriverKind } from "@t3tools/contracts";
import type { ProviderInstance } from "@t3tools/provider-core/server/driver";
import {
  makeInstanceHistorySyncSource,
  makeSupportedProviderHistorySync,
} from "@t3tools/provider-core/server/ProviderHistorySync";
import * as Effect from "effect/Effect";
import { HttpClient } from "effect/http";

import * as ServerConfig from "../../config.ts";
import type { CodexHomeLayout } from "../../provider/Drivers/CodexHomeLayout.ts";
import { resolveCodexLaunchArgs } from "../../provider/codexLaunchArgs.ts";
import { transcribeWithCodexLogin } from "../../provider/codexTranscription.ts";
import { makeCodexUsageHistoryReader } from "../../provider/codexUsageHistory.ts";
import { makeLiveCodexHistorySyncAdapter } from "../../provider/history/CodexHistorySync.ts";

const DRIVER_KIND = ProviderDriverKind.make("codex");

export const betterT3CodexVoiceInput = (draft: {
  readonly auth: ServerProvider["auth"];
}): Pick<ServerProvider, "voiceInput"> => ({
  voiceInput: {
    audioMessages: true,
    // Codex transcribes on the ChatGPT plan; an API key or another endpoint has no such service.
    transcription: draft.auth.status === "authenticated" && draft.auth.type === "chatgpt",
  },
});

/** T3's own ChatGPT sign-in covers models only, so dictation needs a Codex CLI sign-in. */
export const betterT3ManagedCodexVoiceInput: Pick<ServerProvider, "voiceInput"> = {
  voiceInput: { audioMessages: true },
};

/** Adds the usage history Codex keeps on disk to the limits it reports. */
export function betterT3CodexUsage(input: {
  readonly homeLayout: CodexHomeLayout;
  readonly usageAccess: Effect.Effect<boolean>;
}) {
  const readUsageHistory = makeCodexUsageHistoryReader(input.homeLayout.sharedHomePath);
  return {
    historyRates: readUsageHistory.historyRates,
    withHistory: Effect.fnUntraced(function* <
      Snapshot extends { readonly usageLimits?: ServerProviderUsageLimits | undefined },
    >(snapshot: Snapshot) {
      if (snapshot.usageLimits === undefined) return snapshot;
      return {
        ...snapshot,
        usageLimits: yield* readUsageHistory(
          snapshot.usageLimits,
          input.homeLayout.mode === "direct" && (yield* input.usageAccess),
        ),
      };
    }),
  };
}

export const betterT3CodexInstance = Effect.fn("betterT3CodexInstance")(function* (input: {
  readonly instanceId: ProviderInstanceId;
  readonly displayName: string | undefined;
  readonly continuationKey: string;
  readonly config: CodexSettings;
  readonly environment: NodeJS.ProcessEnv;
  readonly helper: Parameters<typeof transcribeWithCodexLogin>[0]["helper"];
}) {
  const httpClient = yield* HttpClient.HttpClient;
  const displayName = input.displayName ?? "Codex";
  const source = makeInstanceHistorySyncSource({
    driverKind: DRIVER_KIND,
    instanceId: input.instanceId,
    continuationKey: input.continuationKey,
    displayName,
    capabilities: { search: true, archived: true, resume: true, activity: false },
  });
  return {
    transcribeAudio: (wav) =>
      transcribeWithCodexLogin({
        helper: input.helper,
        launch: {
          binaryPath: input.config.binaryPath,
          homePath: input.config.homePath,
          launchArgs: resolveCodexLaunchArgs(input.config.launchArgs, input.environment),
          environment: input.environment,
        },
        provider: displayName,
        wav,
      }).pipe(Effect.provideService(HttpClient.HttpClient, httpClient)),
    historySync: makeSupportedProviderHistorySync({
      source,
      adapter: yield* makeLiveCodexHistorySyncAdapter({
        sourceId: source.sourceId,
        config: input.config,
        environment: input.environment,
        cwd: (yield* ServerConfig.ServerConfig).cwd,
      }),
    }),
  } satisfies Pick<ProviderInstance, "transcribeAudio" | "historySync">;
});
