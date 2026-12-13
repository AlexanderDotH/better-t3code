import type {
  CanonicalRequestType,
  ProviderInteractionMode,
  ProviderSandboxMode,
  ProviderSession,
  ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import * as McpProviderSessions from "@t3tools/provider-core/server/McpProviderSessions";
import type { McpProviderSessionConfig } from "@t3tools/provider-core/server/mcpSession";
import * as Option from "effect/Option";
import { deepPlanContextForSession } from "../DeepPlanToolContext.ts";
import type { ProcessRunner } from "../../processRunner.ts";
import type { NativeProviderToolResult } from "./NativeProviderTypes.ts";
import {
  buildNativeHarnessToolCatalog,
  makeNativeHarnessToolExecutor,
  nativeHarnessToolApprovalDetail,
  nativeHarnessToolIsAvailable,
  nativeHarnessToolRequestType,
  nativeHarnessToolRequiresApproval,
  NativeHarnessToolPolicyError,
  type NativeHarnessToolExtension,
} from "./NativeHarnessTools.ts";

export interface NativeProviderHarnessToolDefinition {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: Readonly<Record<string, unknown>>;
}

export interface NativeProviderHarness {
  readonly declarations: (input: {
    readonly threadId: ThreadId;
    readonly cwd: string;
    readonly interactionMode: ProviderInteractionMode | undefined;
    readonly sandboxMode: ProviderSandboxMode | undefined;
    readonly fetchWorker: boolean;
  }) => Effect.Effect<
    ReadonlyArray<NativeProviderHarnessToolDefinition>,
    NativeHarnessToolPolicyError
  >;
  readonly isAvailable: (input: {
    readonly threadId: ThreadId;
    readonly cwd: string;
    readonly toolName: string;
    readonly interactionMode: ProviderInteractionMode | undefined;
    readonly sandboxMode: ProviderSandboxMode | undefined;
    readonly fetchWorker: boolean;
  }) => Effect.Effect<boolean, NativeHarnessToolPolicyError>;
  readonly requiresApproval: (
    toolName: string,
    runtimeMode: ProviderSession["runtimeMode"],
    session?: McpProviderSessionConfig,
  ) => boolean;
  readonly requestType: (toolName: string) => CanonicalRequestType;
  readonly approvalDetail: (toolName: string, args: Readonly<Record<string, unknown>>) => string;
  readonly execute: (input: {
    readonly threadId: ThreadId;
    readonly name: string;
    readonly args: Readonly<Record<string, unknown>>;
    readonly cwd: string;
    readonly environment: NodeJS.ProcessEnv;
    readonly fetchWorker: boolean;
    readonly interactionMode?: ProviderInteractionMode | undefined;
  }) => Effect.Effect<NativeProviderToolResult, NativeHarnessToolPolicyError>;
  readonly releaseThread?: ((threadId: ThreadId) => Effect.Effect<void>) | undefined;
}

/**
 * Builds the provider-neutral direct-tool surface used by native API
 * providers. Drivers can attach scoped extensions such as T3's internal MCP
 * coordination tools and configured user MCP servers.
 */
export const makeNativeProviderHarness = Effect.fn("makeNativeProviderHarness")(function* (
  processRunner: ProcessRunner["Service"],
  options?: {
    readonly extensionForThread?:
      | ((input: {
          readonly threadId: ThreadId;
          readonly cwd: string;
          readonly deepPlanChatReadOnly?: true;
          readonly restrictConfiguredMcp?: true;
        }) => Effect.Effect<NativeHarnessToolExtension, NativeHarnessToolPolicyError>)
      | undefined;
    readonly releaseThread?: ((threadId: ThreadId) => Effect.Effect<void>) | undefined;
  },
) {
  const executor = yield* makeNativeHarnessToolExecutor(processRunner);
  const sessions = Option.getOrUndefined(
    yield* Effect.serviceOption(McpProviderSessions.McpProviderSessions),
  );
  const readSession = (threadId: ThreadId) => sessions?.read(threadId) ?? Effect.undefined;
  const extensionApprovalByToolName = new Map<string, boolean>();
  const extensionsForThread = (
    threadId: ThreadId,
    cwd: string,
    fetchWorker: boolean,
    session: McpProviderSessionConfig | undefined,
    interactionMode: ProviderInteractionMode | undefined,
  ) => {
    const deepPlanChatReadOnly = fetchWorker && session?.capabilities?.has("deep-plan-chat-read");
    return (!fetchWorker || deepPlanChatReadOnly) && options?.extensionForThread
      ? options
          .extensionForThread({
            threadId,
            cwd,
            ...(deepPlanChatReadOnly ? { deepPlanChatReadOnly: true as const } : {}),
            ...(interactionMode === "chat" ? { restrictConfiguredMcp: true as const } : {}),
          })
          .pipe(
            Effect.tap((extension) =>
              Effect.sync(() => {
                for (const declaration of extension.declarations) {
                  if (declaration.requiresApproval !== undefined && !deepPlanChatReadOnly) {
                    extensionApprovalByToolName.set(declaration.name, declaration.requiresApproval);
                  }
                }
              }),
            ),
            Effect.map((extension): ReadonlyArray<NativeHarnessToolExtension> => [extension]),
          )
      : Effect.succeed<ReadonlyArray<NativeHarnessToolExtension>>([]);
  };

  return {
    declarations: Effect.fn("NativeProviderHarness.declarations")(function* (input) {
      const session = yield* readSession(input.threadId);
      const extensions = yield* extensionsForThread(
        input.threadId,
        input.cwd,
        input.fetchWorker,
        session,
        input.interactionMode,
      );
      const declarations = yield* buildNativeHarnessToolCatalog({
        ...input,
        extensions,
        deepPlan: input.fetchWorker ? undefined : deepPlanContextForSession(session),
      });
      return declarations.map(({ name, description, inputSchema }) => ({
        name,
        description,
        inputSchema,
      }));
    }),
    isAvailable: Effect.fn("NativeProviderHarness.isAvailable")(function* (input) {
      const session = yield* readSession(input.threadId);
      const extensions = yield* extensionsForThread(
        input.threadId,
        input.cwd,
        input.fetchWorker,
        session,
        input.interactionMode,
      );
      return nativeHarnessToolIsAvailable({
        ...input,
        extensions,
        deepPlan: input.fetchWorker ? undefined : deepPlanContextForSession(session),
      });
    }),
    requiresApproval: (
      toolName: string,
      runtimeMode: ProviderSession["runtimeMode"],
      session?: McpProviderSessionConfig,
    ) => {
      if (toolName === "t3_thread_read") {
        if (
          session?.capabilities?.has("deep-plan-chat-read") ||
          session?.deepPlan?.phase === "planning"
        )
          return false;
      }
      const extensionRequiresApproval = extensionApprovalByToolName.get(toolName);
      return extensionRequiresApproval === undefined
        ? nativeHarnessToolRequiresApproval(toolName, runtimeMode)
        : extensionRequiresApproval && runtimeMode !== "full-access";
    },
    requestType: nativeHarnessToolRequestType,
    approvalDetail: nativeHarnessToolApprovalDetail,
    execute: Effect.fn("NativeProviderHarness.execute")(function* ({
      threadId,
      fetchWorker,
      ...input
    }) {
      const session = yield* readSession(threadId);
      const extensions = yield* extensionsForThread(
        threadId,
        input.cwd,
        fetchWorker,
        session,
        input.interactionMode,
      );
      const extension = extensions.find((candidate) =>
        candidate.declarations.some((declaration) => declaration.name === input.name),
      );
      if (!extension) return yield* executor.execute(input);
      const result = yield* extension.execute(input);
      return result ?? (yield* executor.execute(input));
    }),
    ...(options?.releaseThread ? { releaseThread: options.releaseThread } : {}),
  } satisfies NativeProviderHarness;
});
