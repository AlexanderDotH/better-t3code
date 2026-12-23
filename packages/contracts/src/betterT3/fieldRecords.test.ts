import { expect, it } from "vite-plus/test";

import { ExecutionEnvironmentCapabilities } from "../environment.ts";
import { ModelCapabilities } from "../model.ts";
import {
  OrchestrationV2AppThread,
  OrchestrationV2Command,
  OrchestrationV2ConversationMessage,
  OrchestrationV2Run,
  OrchestrationV2ThreadLaunchInput,
  OrchestrationV2ThreadShell,
  OrchestrationV2ThreadShellPatch,
  OrchestrationV2TurnItem,
  OrchestrationV2TurnItemJson,
} from "../orchestrationV2.ts";
import { ThreadTokenUsageSnapshot } from "../providerRuntime.ts";
import { ServerProviderUsageWindow } from "../providerUsageLimits.ts";
import { PullRequestCheck } from "../pullRequest.ts";
import { ResourceMonitorCapabilities } from "../resourceTelemetry.ts";
import { ServerProviderAuth, ServerProviderModel } from "../server.ts";
import { ClientSettingsPatch, ClientSettingsSchema } from "../settings.ts";
import { UsageBucket, UsageSource } from "../usage.ts";
import { BetterT3EnvironmentCapabilityFields } from "./environmentCapabilities.ts";
import { BetterT3ModelCapabilityFields } from "./modelSupport.ts";
import {
  BetterT3AppThreadFields,
  BetterT3ConversationMessageFields,
  BetterT3DelegatedTaskFields,
  BetterT3MessageDispatchCommandFields,
  BetterT3MessageDispatchFields,
  BetterT3MessageReplyFields,
  BetterT3RunFields,
  BetterT3ThreadShellFields,
  BetterT3UserMessageFields,
} from "./orchestrationV2Fields.ts";
import { BetterT3ThreadTokenUsageFields } from "./providerRuntimeFields.ts";
import { BetterT3PullRequestCheckFields } from "./pullRequestFields.ts";
import { BetterT3ResourceMonitorCapabilityFields } from "./resourceMonitor.ts";
import { BetterT3ProviderAuthFields, BetterT3ProviderModelFields } from "./serverFields.ts";
import { BetterT3ClientSettingsFields, BetterT3ClientSettingsPatchFields } from "./settings.ts";
import { BetterT3UsageBucketFields, BetterT3UsageSourceFields } from "./usage.ts";
import { BetterT3UsageWindowFields } from "./usageLimits.ts";

const command = (type: string) =>
  OrchestrationV2Command.members.find((member) => member.fields.type.literal === type)?.fields;
const turnItem = (type: string) =>
  OrchestrationV2TurnItem.members.find((member) => member.fields.type.literal === type)?.fields;
const turnItemJson = (type: string) =>
  OrchestrationV2TurnItemJson.members.find((member) => member.fields.type.literal === type)?.fields;

// These structs spread the fork's record before their own keys, so TypeScript does not report a key
// that both define: the struct's own key would silently replace the fork's field on the wire.
it.each<readonly [string, object | undefined, object]>([
  ["app thread", OrchestrationV2AppThread.fields, BetterT3AppThreadFields],
  ["thread shell", OrchestrationV2ThreadShell.fields, BetterT3ThreadShellFields],
  ["thread shell patch", OrchestrationV2ThreadShellPatch.fields, BetterT3ThreadShellFields],
  ["run", OrchestrationV2Run.fields, BetterT3RunFields],
  ["message", OrchestrationV2ConversationMessage.fields, BetterT3ConversationMessageFields],
  ["user message item", turnItem("user_message"), BetterT3UserMessageFields],
  ["assistant message item", turnItem("assistant_message"), BetterT3MessageReplyFields],
  ["user message JSON", turnItemJson("user_message"), BetterT3UserMessageFields],
  ["assistant message JSON", turnItemJson("assistant_message"), BetterT3MessageReplyFields],
  ["message dispatch", command("message.dispatch"), BetterT3MessageDispatchCommandFields],
  ["delegated task", command("delegated_task.request"), BetterT3DelegatedTaskFields],
  [
    "thread launch message",
    OrchestrationV2ThreadLaunchInput.fields.initialMessage.schema.members[0].fields,
    BetterT3MessageDispatchFields,
  ],
  ["client settings", ClientSettingsSchema.fields, BetterT3ClientSettingsFields],
  ["client settings patch", ClientSettingsPatch.fields, BetterT3ClientSettingsPatchFields],
  ["capabilities", ExecutionEnvironmentCapabilities.fields, BetterT3EnvironmentCapabilityFields],
  ["provider auth", ServerProviderAuth.fields, BetterT3ProviderAuthFields],
  ["provider model", ServerProviderModel.fields, BetterT3ProviderModelFields],
  ["model capabilities", ModelCapabilities.fields, BetterT3ModelCapabilityFields],
  ["token usage", ThreadTokenUsageSnapshot.fields, BetterT3ThreadTokenUsageFields],
  ["usage window", ServerProviderUsageWindow.fields, BetterT3UsageWindowFields],
  ["usage bucket", UsageBucket.fields, BetterT3UsageBucketFields],
  ["usage source", UsageSource.fields, BetterT3UsageSourceFields],
  ["pull request check", PullRequestCheck.fields, BetterT3PullRequestCheckFields],
  ["resource monitor", ResourceMonitorCapabilities.fields, BetterT3ResourceMonitorCapabilityFields],
])("keeps every fork field of the %s", (_name, fields = {}, record) => {
  const own = new Map(Object.entries(fields));
  const replaced = Object.entries(record).filter(([key, schema]) => own.get(key) !== schema);
  expect(replaced.map(([key]) => key)).toEqual([]);
});
