import {
  McpCapabilityUnavailableError,
  OrchestratorMcpFailure,
  VaultMcpChangeInput,
  VaultMcpChangeResult,
  VaultMcpFailure,
  VaultMcpSearchInput,
  VaultMcpSearchResult,
  VaultMcpUseInput,
  VaultMcpUseResult,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as OnePasswordVault from "../../../secrets/OnePasswordVault.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const shared = {
  failure: Schema.Union([VaultMcpFailure, McpCapabilityUnavailableError, OrchestratorMcpFailure]),
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    OnePasswordVault.OnePasswordVault,
  ],
};

const VaultSearchTool = Tool.make("t3_vault_search", {
  ...shared,
  description:
    "Search the user's 1Password items. When a task needs a login, token or key the user may keep in 1Password, search here first, before request_secret or asking in chat. Results hold titles, usernames and websites, plus field ids for items prepared or used before; never values.",
  parameters: VaultMcpSearchInput,
  success: VaultMcpSearchResult,
})
  .annotate(Tool.Title, "Search 1Password")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hasVaultCapability);

const VaultUseTool = Tool.make("t3_vault_use", {
  ...shared,
  description:
    "Use 1Password values: one item, or several in one call. Name only the items the task needs; T3 reads just those from 1Password and keeps them in memory, so using one again is instant. prepare: before you start, read every item the whole task will need in one call, so 1Password asks the user once, up front; returns field ids, never values. file: read each returned path inside your command, e.g. TOKEN=\"$(cat <file>)\", and never print the value. fill: type one item's password into a password field from preview_snapshot, only on the item's own website; never type a password with preview_act. otp: get the current two-factor code.",
  parameters: VaultMcpUseInput,
  success: VaultMcpUseResult,
})
  .annotate(Tool.Title, "Use 1Password values")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hasVaultCapability);

const VaultChangeTool = Tool.make("t3_vault_change", {
  ...shared,
  description:
    "Create or update a 1Password item, or reload every item after the user changed 1Password. Waits until the user approves a card in this thread. Never pass a password: generatePassword lets 1Password make one.",
  parameters: VaultMcpChangeInput,
  success: VaultMcpChangeResult,
})
  .annotate(Tool.Title, "Change 1Password")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, true)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hasVaultCapability);

export const VaultToolkit = Toolkit.make(VaultSearchTool, VaultUseTool, VaultChangeTool);
