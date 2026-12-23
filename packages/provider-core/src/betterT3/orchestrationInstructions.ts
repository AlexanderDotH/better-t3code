const vaultToolInstructions = (loadTools: string) => `## T3 Code 1Password

The user keeps logins, tokens and keys in 1Password. \`t3_vault_search\` finds them and \`t3_vault_use\` uses them without showing a value; look there before \`request_secret\` or asking in chat.${loadTools}
Before you start a task, decide which of them the whole task will need. Search for each, then call \`t3_vault_use\` once with \`action: "prepare"\` and all of them, so 1Password asks the user for approval now rather than in the middle of the work. Prepare only what the task needs; later \`file\`, \`fill\` and \`otp\` calls on prepared items are instant. Scripts that read \`op://\` references get prepared items from T3 through \`T3_VAULT_URL\`, so prepare the items those references name as well; \`prepare\` accepts a reference's item id as is. Skip this when the task needs no credentials. If one more turns up later, prepare it then.`;

/** For sessions holding the `vault` capability: gather credentials before the work starts. */
export const T3_CODE_VAULT_TOOL_INSTRUCTIONS = vaultToolInstructions("");

export const T3_CODE_VAULT_TOOL_INSTRUCTIONS_WITH_TOOL_SEARCH = vaultToolInstructions(
  " Load them with ToolSearch `select:mcp__t3-code__t3_vault_search,mcp__t3-code__t3_vault_use`.",
);

export const betterT3VaultSection = (hasVaultTools: boolean | undefined): string =>
  hasVaultTools ? `\n${T3_CODE_VAULT_TOOL_INSTRUCTIONS}\n` : "";

/** Vault guidance for a prompt; a compacted conversation has lost the copy it was given. */
export const betterT3VaultPromptPart = (input: {
  readonly hasVaultTools?: boolean;
  readonly orchestrationDelivered: boolean;
  readonly vaultInstructionsDelivered?: boolean;
}): string | undefined =>
  input.hasVaultTools && !(input.orchestrationDelivered && input.vaultInstructionsDelivered)
    ? T3_CODE_VAULT_TOOL_INSTRUCTIONS
    : undefined;
