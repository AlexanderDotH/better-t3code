import type { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts";
import {
  makeInstanceHistorySyncSource,
  makeUnsupportedProviderHistorySync,
} from "@t3tools/provider-core/server/ProviderHistorySync";

export const betterT3HistorySync = (input: {
  readonly driverKind: ProviderDriverKind;
  readonly instanceId: ProviderInstanceId;
  readonly continuationKey: string;
  readonly displayName: string;
}) =>
  makeUnsupportedProviderHistorySync({
    source: makeInstanceHistorySyncSource({
      ...input,
      capabilities: { search: false, archived: false, resume: false, activity: false },
    }),
    reason: "The Cursor SDK does not expose native conversation history discovery.",
  });
