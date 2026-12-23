import {
  type ChatVisualMode,
  ChatVisualModeSyncRecord as ChatVisualModeSyncRecordSchema,
  type ChatVisualModeSyncRecordV2,
  chatVisualModeToLegacyRecord,
  resolveChatVisualModeRecord,
  DEFAULT_CHAT_VISUAL_MODE,
  type EnvironmentId,
} from "@t3tools/contracts";
import {
  planChatVisualModeSync,
  selectLatestChatVisualModeRecord,
  chatVisualModeSyncWritePatch,
  settleChatVisualModeSyncWrites,
  type ChatVisualModeSyncWrite,
} from "@t3tools/client-runtime/chat-visual-mode-sync";
import * as Schema from "effect/Schema";
import { msg } from "gt-react";
import { useEffect, useRef, useState } from "react";

import { toastManager } from "./components/ui/toast";
import { useLocalStorage } from "./hooks/useLocalStorage";
import { m } from "./betterT3/messages";
import {
  persistClientSettingsUpdate,
  useClientSettings,
  useClientSettingsHydrated,
} from "./hooks/useSettings";
import { useInterfaceTranslator } from "./hooks/useInterfaceTranslator";
import { randomUUID } from "./lib/utils";
import { useEnvironments } from "./state/environments";
import { serverEnvironment } from "./state/server";
import { useAtomCommand } from "./state/use-atom-command";

const CHAT_VISUAL_MODE_SYNC_STORAGE_KEY = "t3code:chat-visual-mode-sync:v1";

const ChatVisualModeSyncCache = Schema.NullOr(ChatVisualModeSyncRecordSchema);

interface ChatVisualModeUpdateClock {
  readonly now: () => number;
  readonly updateId: () => string;
}

function makeUpdateId(): string {
  return `web:${randomUUID()}`;
}

let latestObservedUpdatedAt = -1;

const DEFAULT_UPDATE_CLOCK: ChatVisualModeUpdateClock = {
  now: Date.now,
  updateId: makeUpdateId,
};

export function createChatVisualModeSyncRecord(
  mode: ChatVisualMode,
  clock: ChatVisualModeUpdateClock = DEFAULT_UPDATE_CLOCK,
  previousUpdatedAt = -1,
): ChatVisualModeSyncRecordV2 {
  return {
    mode,
    updatedAt: Math.max(clock.now(), previousUpdatedAt + 1),
    updateId: clock.updateId(),
  };
}

export function resolveChatVisualMode(record: ChatVisualModeSyncRecordV2 | null): ChatVisualMode {
  return record?.mode ?? DEFAULT_CHAT_VISUAL_MODE;
}

function formatEnvironmentLabels(labels: ReadonlyArray<string>): string {
  if (labels.length <= 1) return labels[0] ?? "";
  if (labels.length === 2) return `${labels[0]} and ${labels[1]}`;
  return `${labels.slice(0, -1).join(", ")}, and ${labels.at(-1)}`;
}

export function chatVisualModeSyncStatusText(input: {
  readonly deferredEnvironmentLabels?: ReadonlyArray<string>;
  readonly failedEnvironmentLabels: ReadonlyArray<string>;
  readonly unsupportedEnvironmentLabels: ReadonlyArray<string>;
}): string | null {
  const messages: string[] = [];
  if (input.failedEnvironmentLabels.length > 0) {
    messages.push(
      `Couldn’t sync to ${formatEnvironmentLabels(input.failedEnvironmentLabels)}. We’ll retry automatically.`,
    );
  }
  if (input.unsupportedEnvironmentLabels.length > 0) {
    messages.push(
      `Update ${formatEnvironmentLabels(input.unsupportedEnvironmentLabels)} to sync this setting.`,
    );
  }
  if ((input.deferredEnvironmentLabels?.length ?? 0) > 0) {
    messages.push(
      `Waiting for ${formatEnvironmentLabels(input.deferredEnvironmentLabels ?? [])} to reconnect.`,
    );
  }
  return messages.length > 0 ? messages.join(" ") : null;
}

function recordsMatch(
  left: ChatVisualModeSyncRecordV2 | null,
  right: ChatVisualModeSyncRecordV2 | null,
): boolean {
  return (
    left === right ||
    (left !== null &&
      right !== null &&
      left.mode === right.mode &&
      left.updatedAt === right.updatedAt &&
      left.updateId === right.updateId)
  );
}

function writeKey(write: ChatVisualModeSyncWrite<EnvironmentId>): string {
  return [
    write.environmentId,
    write.recordVersion ?? 1,
    write.record.updatedAt,
    write.record.updateId,
    write.record.mode,
  ].join(":");
}

function writesMatch(
  left: ReadonlyArray<ChatVisualModeSyncWrite<EnvironmentId>>,
  right: ReadonlyArray<ChatVisualModeSyncWrite<EnvironmentId>>,
): boolean {
  return (
    left.length === right.length &&
    left.every((write, index) => writeKey(write) === writeKey(right[index]!))
  );
}

type ChatVisualModeCacheUpdate =
  | ChatVisualModeSyncRecordV2
  | null
  | ((current: ChatVisualModeSyncRecordV2 | null) => ChatVisualModeSyncRecordV2 | null);

function useChatVisualModeSyncCache() {
  const durableRecord = useClientSettings(
    (settings) => settings.chatVisualModeLocalRecordV2 ?? null,
  );
  const durableLegacyRecord = useClientSettings(
    (settings) => settings.chatVisualModeLocalRecord ?? null,
  );
  const [legacyRecord, clearLegacyRecord] = useLocalStorage(
    CHAT_VISUAL_MODE_SYNC_STORAGE_KEY,
    null,
    ChatVisualModeSyncCache,
  );
  const translate = useInterfaceTranslator().message;
  const setRecord = (update: ChatVisualModeCacheUpdate) => {
    void persistClientSettingsUpdate((settings) => {
      const current = resolveChatVisualModeRecord(
        legacyRecord,
        resolveChatVisualModeRecord(
          settings.chatVisualModeLocalRecord,
          settings.chatVisualModeLocalRecordV2,
        ),
      );
      const next = typeof update === "function" ? update(current) : update;
      const record =
        typeof update === "function" || next === null
          ? next
          : selectLatestChatVisualModeRecord(current, next);
      return {
        ...settings,
        chatVisualModeLocalRecordV2: record,
        chatVisualModeLocalRecord: record === null ? null : chatVisualModeToLegacyRecord(record),
      };
    })
      .then(() => clearLegacyRecord(null))
      .catch(() => {
        toastManager.add({
          type: "error",
          title: translate("settings.betterT3.chatAppearanceSaveFailed"),
        });
      });
  };
  const record = resolveChatVisualModeRecord(
    legacyRecord,
    resolveChatVisualModeRecord(durableLegacyRecord, durableRecord),
  );
  return [
    record,
    setRecord,
    durableRecord !== null && recordsMatch(durableRecord, record),
  ] as const;
}

export function useChatVisualMode(): ChatVisualMode {
  const [record] = useChatVisualModeSyncCache();
  return resolveChatVisualMode(record);
}

export function useChatVisualModeSyncStatus() {
  const [localRecord] = useChatVisualModeSyncCache();
  const { environments } = useEnvironments();
  const configured = environments.flatMap((environment) => {
    const config = environment.serverConfig;
    return config === null
      ? []
      : [
          {
            environmentId: environment.environmentId,
            environmentSettingsVersion: config.environment.capabilities.environmentSettingsVersion,
            connected: environment.connection.phase === "connected",
            record: config.settings.chatVisualModeSyncRecord ?? null,
            recordV2: config.settings.chatVisualModeSyncRecordV2 ?? null,
          },
        ];
  });
  const plan = planChatVisualModeSync({
    localRecord: null,
    localRecordV2: localRecord,
    environments: configured,
  });
  const labels = new Map(
    environments.map((environment) => [environment.environmentId, environment.label]),
  );
  return {
    unsupportedEnvironmentLabels: plan.unsupportedEnvironmentIds.map((id) => labels.get(id) ?? id),
    deferredEnvironmentLabels: plan.deferredEnvironmentIds.map((id) => labels.get(id) ?? id),
    isSyncing: plan.writes.length > 0,
    isLocalOnly: !configured.some((environment) => environment.connected),
  };
}

export function useSetChatVisualMode(): (mode: ChatVisualMode) => void {
  const [, setRecord] = useChatVisualModeSyncCache();
  return (mode: ChatVisualMode) => {
    setRecord((current) =>
      createChatVisualModeSyncRecord(
        mode,
        DEFAULT_UPDATE_CLOCK,
        Math.max(current?.updatedAt ?? -1, latestObservedUpdatedAt),
      ),
    );
  };
}

export function ChatVisualModeSyncCoordinator() {
  const [localRecord, setLocalRecord, hasDurableRecord] = useChatVisualModeSyncCache();
  const settingsHydrated = useClientSettingsHydrated();
  const { environments, isReady } = useEnvironments();
  const persistServerSettings = useAtomCommand(serverEnvironment.updateSettings, {
    label: "chat visual mode settings sync",
    reportFailure: false,
  });
  const [pendingWrites, setPendingWrites] = useState<
    ReadonlyArray<ChatVisualModeSyncWrite<EnvironmentId>>
  >([]);
  const [failedWriteKeyByEnvironment, setFailedWriteKeyByEnvironment] = useState<
    ReadonlyMap<EnvironmentId, string>
  >(() => new Map());
  const activeWriteKeys = useRef(new Set<string>());
  const confirmedWriteKeys = useRef(new Set<string>());
  const mounted = useRef(true);

  const syncEnvironments = environments.flatMap((environment) => {
    const config = environment.serverConfig;
    if (config === null) return [];
    return [
      {
        environmentId: environment.environmentId,
        environmentSettingsVersion: config.environment.capabilities.environmentSettingsVersion,
        connected: environment.connection.phase === "connected",
        record: config.settings.chatVisualModeSyncRecord ?? null,
        recordV2: config.settings.chatVisualModeSyncRecordV2 ?? null,
      },
    ];
  });
  const labelByEnvironmentId = new Map(
    environments.map(({ environmentId, label }) => [environmentId, label] as const),
  );
  const plan = planChatVisualModeSync<EnvironmentId>({
    localRecord: null,
    localRecordV2: localRecord,
    environments: syncEnvironments,
    pendingWrites,
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clear failed RPC attempts when a server disconnects or its pending setting changes, so reconnect can retry
  useEffect(() => {
    const connectedEnvironmentIds = new Set(
      syncEnvironments
        .filter((environment) => environment.connected)
        .map((environment) => environment.environmentId),
    );
    const pendingWriteKeyByEnvironment = new Map(
      plan.pendingWrites.map((write) => [write.environmentId, writeKey(write)] as const),
    );
    // oxlint-disable-next-line react/set-state-in-effect -- reset server retry suppression after disconnect or a replacement settings record
    setFailedWriteKeyByEnvironment((current) => {
      const next = new Map(
        [...current].filter(
          ([environmentId, key]) =>
            connectedEnvironmentIds.has(environmentId) &&
            pendingWriteKeyByEnvironment.get(environmentId) === key,
        ),
      );
      return next.size === current.size ? current : next;
    });
  }, [plan.pendingWrites, syncEnvironments]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- retire acknowledged write leases when the server settings snapshot catches up
  useEffect(() => {
    const plannedWriteKeys = new Set(plan.writes.map(writeKey));
    for (const key of confirmedWriteKeys.current) {
      if (!plannedWriteKeys.has(key)) confirmedWriteKeys.current.delete(key);
    }
  }, [plan.writes]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- prevent in-flight server RPC completions from updating an unmounted coordinator
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reconcile durable client preferences with connected server settings and send pending RPC writes
  useEffect(() => {
    if (!settingsHydrated || !isReady || plan.winner === null) return;
    latestObservedUpdatedAt = Math.max(latestObservedUpdatedAt, plan.winner.updatedAt);

    if (!hasDurableRecord || !recordsMatch(localRecord, plan.nextLocalRecord)) {
      setLocalRecord(plan.nextLocalRecord);
    }
    // oxlint-disable-next-line react/set-state-in-effect -- retain unacknowledged server writes across disconnects and remote settings snapshots
    setPendingWrites((current) =>
      writesMatch(current, plan.pendingWrites) ? current : plan.pendingWrites,
    );

    const writes = plan.writes.filter((write) => {
      const key = writeKey(write);
      return (
        !activeWriteKeys.current.has(key) &&
        !confirmedWriteKeys.current.has(key) &&
        failedWriteKeyByEnvironment.get(write.environmentId) !== key
      );
    });
    if (writes.length === 0) return;

    for (const write of writes) activeWriteKeys.current.add(writeKey(write));
    void Promise.all(
      writes.map(async (write) => {
        const result = await persistServerSettings({
          environmentId: write.environmentId,
          input: { patch: chatVisualModeSyncWritePatch(write) },
        });
        return {
          environmentId: write.environmentId,
          status: result._tag === "Success" ? ("success" as const) : ("failure" as const),
        };
      }),
    ).then((outcomes) => {
      for (const write of writes) activeWriteKeys.current.delete(writeKey(write));
      if (!mounted.current) return;

      const settlement = settleChatVisualModeSyncWrites(plan, outcomes);
      for (const write of writes) {
        const key = writeKey(write);
        if (
          outcomes.some(
            (outcome) =>
              outcome.environmentId === write.environmentId && outcome.status === "success",
          )
        ) {
          confirmedWriteKeys.current.add(key);
        }
      }
      setPendingWrites((current) =>
        writesMatch(current, settlement.pendingWrites) ? current : settlement.pendingWrites,
      );
      setFailedWriteKeyByEnvironment((current) => {
        const next = new Map(current);
        for (const write of writes) {
          const outcome = outcomes.find(
            ({ environmentId }) => environmentId === write.environmentId,
          );
          if (outcome?.status === "failure") next.set(write.environmentId, writeKey(write));
          if (outcome?.status === "success") next.delete(write.environmentId);
        }
        return next;
      });

      if (settlement.failedEnvironmentIds.length === 0) return;

      const failedEnvironmentLabels = settlement.failedEnvironmentIds.map(
        (environmentId) => labelByEnvironmentId.get(environmentId) ?? environmentId,
      );
      toastManager.add({
        type: "error",
        title: settlement.hasPartialFailure
          ? m(msg("Some servers didn’t sync"))
          : m(msg("Chat visuals didn’t sync")),
        description:
          chatVisualModeSyncStatusText({
            failedEnvironmentLabels,
            unsupportedEnvironmentLabels: [],
          }) ?? undefined,
      });
    });
  }, [
    failedWriteKeyByEnvironment,
    hasDurableRecord,
    isReady,
    labelByEnvironmentId,
    localRecord,
    persistServerSettings,
    plan,
    setLocalRecord,
    settingsHydrated,
  ]);

  return null;
}
