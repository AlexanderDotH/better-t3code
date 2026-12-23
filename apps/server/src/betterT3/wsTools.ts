import {
  McpConfigError,
  type McpMutationResult,
  type ProjectId,
  ProjectKnowledgeError,
  type ProjectKnowledgeScope,
  ProjectMemoryError,
  type ProjectMemoryOperation,
  resolveBetterT3FeatureFlag,
  ThreadId,
  WS_METHODS,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { FetchHttpClient } from "effect/http";

import * as AgentApps from "../agentApps/AgentApps.ts";
import * as AgentAppThreads from "../agentApps/AgentAppThreads.ts";
import * as AgentArchive from "../agentArchive/AgentArchive.ts";
import * as Extensions from "../extensions/Extensions.ts";
import { adoptMcpServer } from "../mcp/AgentMcpServerAdoption.ts";
import * as AgentMcpServers from "../mcp/AgentMcpServers.ts";
import { McpConfigEngine } from "../mcp/McpConfigEngine.ts";
import { McpConfigurationReconciler } from "../mcp/McpConfigurationReconciler.ts";
import { McpRuntimeRegistry } from "../mcp/McpRuntimeRegistry.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import {
  ProjectKnowledge,
  type ProjectKnowledgeWorkspace,
} from "../projectKnowledge/ProjectKnowledge.ts";
import * as ProjectMemoryStore from "../projectMemory/ProjectMemoryStore.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as OnePasswordVault from "../secrets/OnePasswordVault.ts";
import * as ServerSettings from "../serverSettings.ts";
import { previewRegistrySkill, searchExtensionCatalog } from "../skills/extensionCatalog.ts";
import { SkillEngine } from "../skills/Services/SkillEngine.ts";
import { pickWsRpcGroup } from "./wsRpcGroup.ts";
import { BETTER_T3_TOOL_WS_RPC_TAGS } from "./wsTags.ts";

const ToolWsRpcGroup = pickWsRpcGroup(BETTER_T3_TOOL_WS_RPC_TAGS);

export const layerToolWsRpc = ToolWsRpcGroup.toLayer(
  Effect.gen(function* () {
    const threadManagement = yield* ThreadManagementService.ThreadManagementService;
    const projectStore = yield* ProjectStore.ProjectStoreV2;
    const providerRegistry = yield* ProviderRegistry.ProviderRegistry;
    const serverSettings = yield* ServerSettings.ServerSettingsService;
    const extensions = yield* Extensions.Extensions;
    const agentApps = yield* AgentApps.AgentApps;
    const agentArchive = yield* AgentArchive.AgentArchive;
    const agentAppThreads = yield* AgentAppThreads.makeAgentAppThreads;
    const adoptionContext = yield* Effect.context<
      ServerSettings.ServerSettingsService | McpConfigEngine | AgentMcpServers.AgentMcpServers
    >();
    const onePasswordVault = yield* OnePasswordVault.OnePasswordVault;
    const resolveProjectMemoryScope = Effect.fn("ws.resolveProjectMemoryScope")(function* (
      projectId: ProjectId,
      operation: ProjectMemoryOperation,
    ) {
      const project = yield* projectStore
        .getShell(projectId)
        .pipe(
          Effect.mapError(
            (cause) => new ProjectMemoryError({ reason: "operation_failed", operation, cause }),
          ),
        );
      if (Option.isNone(project)) {
        return yield* new ProjectMemoryError({
          reason: "workspace_unavailable",
          operation,
        });
      }
      const firstThreadId = yield* threadManagement.listActiveShellIndex().pipe(
        Effect.map((threads) => {
          const threadId = threads.find((thread) => thread.projectId === projectId)?.id;
          return threadId === undefined ? Option.none<ThreadId>() : Option.some(threadId);
        }),
        Effect.mapError(
          (cause) => new ProjectMemoryError({ reason: "operation_failed", operation, cause }),
        ),
      );
      return {
        projectId,
        workspaceRoot: project.value.workspaceRoot,
        threadId: Option.getOrElse(firstThreadId, () =>
          ThreadId.make(`project-memory-settings:${projectId}`),
        ),
        actor: "root" as const,
      };
    });
    const projectKnowledge = yield* ProjectKnowledge;
    // The search root is the thread's worktree; notes always live with the project's root.
    const resolveProjectKnowledgeWorkspace = Effect.fn("ws.resolveProjectKnowledgeWorkspace")(
      function* (scope: ProjectKnowledgeScope) {
        const unavailable = () => new ProjectKnowledgeError({ reason: "workspace_unavailable" });
        const settings = yield* serverSettings.getSettings.pipe(Effect.mapError(unavailable));
        if (!resolveBetterT3FeatureFlag(settings.betterT3Environment, "knowledge.graph")) {
          return yield* new ProjectKnowledgeError({
            reason: "disabled",
            detail: "Project knowledge is switched off on this environment.",
          });
        }
        const memory = yield* resolveProjectMemoryScope(scope.projectId, "read").pipe(
          Effect.mapError(unavailable),
        );
        if (scope.threadId === undefined) {
          return {
            workspaceRoot: memory.workspaceRoot,
            memory,
          } satisfies ProjectKnowledgeWorkspace;
        }
        const { thread } = yield* threadManagement
          .getThreadRecords(scope.threadId, [])
          .pipe(Effect.mapError(unavailable));
        if (thread.projectId !== scope.projectId) {
          return yield* new ProjectKnowledgeError({
            reason: "workspace_unavailable",
            detail: "The thread belongs to another project.",
          });
        }
        return {
          workspaceRoot: thread.worktreePath ?? memory.workspaceRoot,
          memory: { ...memory, threadId: thread.id },
        } satisfies ProjectKnowledgeWorkspace;
      },
    );
    const projectMemory = yield* ProjectMemoryStore.ProjectMemoryStore;
    const skillEngine = yield* SkillEngine;
    const mcpConfigEngine = yield* McpConfigEngine;
    const mcpRuntimeRegistry = yield* McpRuntimeRegistry;
    const mcpConfigurationReconciler = yield* McpConfigurationReconciler;
    const reconcileMcpMutation = (mutation: Effect.Effect<McpMutationResult, McpConfigError>) =>
      mutation.pipe(
        Effect.flatMap((persisted) =>
          mcpConfigurationReconciler.reconcileCurrent.pipe(
            Effect.map((liveApplyResults) => ({
              servers: persisted.servers,
              liveApplyResults: [...liveApplyResults],
            })),
            Effect.mapError(
              (cause) =>
                new McpConfigError({
                  detail: cause.message || "Failed to reconcile MCP configuration.",
                  cause,
                }),
            ),
          ),
        ),
      );

    return ToolWsRpcGroup.of({
      [WS_METHODS.projectMemoryView]: (input) =>
        resolveProjectMemoryScope(input.projectId, "document-view").pipe(
          Effect.flatMap((scope) => projectMemory.view(scope, input)),
        ),
      [WS_METHODS.projectMemoryUpdateSettings]: (input) =>
        resolveProjectMemoryScope(input.projectId, "settings-update").pipe(
          Effect.flatMap((scope) => projectMemory.updateSettings(scope, input)),
        ),
      [WS_METHODS.projectMemoryReplace]: (input) =>
        resolveProjectMemoryScope(input.projectId, "document-replace").pipe(
          Effect.flatMap((scope) => projectMemory.replaceDocument(scope, input)),
        ),
      [WS_METHODS.projectMemoryImport]: (input) =>
        resolveProjectMemoryScope(input.projectId, "import").pipe(
          Effect.flatMap((scope) => projectMemory.import(scope, input)),
        ),
      [WS_METHODS.projectMemoryClear]: (input) =>
        resolveProjectMemoryScope(input.projectId, "document-clear").pipe(
          Effect.flatMap((scope) => projectMemory.clearDocument(scope, input)),
        ),
      [WS_METHODS.projectKnowledgeFind]: ({ scope, ...input }) =>
        resolveProjectKnowledgeWorkspace(scope).pipe(
          Effect.flatMap((workspace) => projectKnowledge.find(workspace, input)),
        ),
      [WS_METHODS.projectKnowledgePlace]: ({ scope, ...input }) =>
        resolveProjectKnowledgeWorkspace(scope).pipe(
          Effect.flatMap((workspace) => projectKnowledge.place(workspace, input)),
        ),
      [WS_METHODS.projectKnowledgeMap]: ({ scope, ...input }) =>
        resolveProjectKnowledgeWorkspace(scope).pipe(
          Effect.flatMap((workspace) => projectKnowledge.map(workspace, input)),
        ),
      [WS_METHODS.projectKnowledgeGraph]: ({ scope, ...input }) =>
        resolveProjectKnowledgeWorkspace(scope).pipe(
          Effect.flatMap((workspace) => projectKnowledge.graph(workspace, input)),
        ),
      [WS_METHODS.projectKnowledgeNotes]: ({ scope }) =>
        resolveProjectKnowledgeWorkspace(scope).pipe(Effect.flatMap(projectKnowledge.notes)),
      [WS_METHODS.projectKnowledgeSaveNote]: ({ scope, ...input }) =>
        resolveProjectKnowledgeWorkspace(scope).pipe(
          Effect.flatMap((workspace) => projectKnowledge.saveNote(workspace, input)),
        ),
      [WS_METHODS.projectKnowledgeDeleteNote]: ({ scope, ...input }) =>
        resolveProjectKnowledgeWorkspace(scope).pipe(
          Effect.flatMap((workspace) => projectKnowledge.deleteNote(workspace, input)),
        ),
      [WS_METHODS.skillsList]: (input) => skillEngine.list(input),
      [WS_METHODS.extensionCatalogSearch]: (input) =>
        searchExtensionCatalog(input).pipe(Effect.provide(FetchHttpClient.layer)),
      [WS_METHODS.skillsPreviewRegistry]: (input) =>
        previewRegistrySkill(input).pipe(Effect.provide(FetchHttpClient.layer)),
      [WS_METHODS.skillsInstallRegistry]: (input) => skillEngine.installRegistry(input),
      [WS_METHODS.skillsDiscoverImportSources]: (_input) => skillEngine.discoverImportSources,
      [WS_METHODS.skillsImportSources]: (input) => skillEngine.importSources(input),
      [WS_METHODS.skillsCreate]: (input) => skillEngine.create(input),
      [WS_METHODS.skillsShare]: (input) => skillEngine.share(input),
      [WS_METHODS.skillsUpdate]: (input) => skillEngine.update(input),
      [WS_METHODS.skillsRename]: (input) => skillEngine.rename(input),
      [WS_METHODS.skillsDelete]: (input) => skillEngine.delete(input),
      [WS_METHODS.skillsSetEnabled]: (input) => skillEngine.setEnabled(input),
      [WS_METHODS.mcpList]: (_input) => mcpConfigEngine.list,
      [WS_METHODS.mcpDiscoverImportSources]: (_input) => mcpConfigEngine.discoverImportSources,
      [WS_METHODS.mcpCreate]: (input) => reconcileMcpMutation(mcpConfigEngine.create(input.server)),
      [WS_METHODS.mcpUpdate]: (input) => reconcileMcpMutation(mcpConfigEngine.update(input.server)),
      [WS_METHODS.mcpDelete]: (input) => reconcileMcpMutation(mcpConfigEngine.delete(input.id)),
      [WS_METHODS.mcpSetEnabled]: (input) =>
        reconcileMcpMutation(mcpConfigEngine.setEnabled(input.id, input.enabled)),
      [WS_METHODS.mcpSetProviderEnabled]: (input) =>
        reconcileMcpMutation(mcpConfigEngine.setProviderEnabled(input)),
      [WS_METHODS.mcpImportCursorJson]: (input) =>
        reconcileMcpMutation(mcpConfigEngine.importCursorJson(input)),
      [WS_METHODS.mcpImportSources]: (input) =>
        reconcileMcpMutation(mcpConfigEngine.importSources(input)),
      [WS_METHODS.mcpExportCursorJson]: (input) => mcpConfigEngine.exportCursorJson(input),
      [WS_METHODS.mcpProviderStatus]: (input) =>
        providerRegistry.getProviders.pipe(
          Effect.flatMap((providers) =>
            mcpConfigEngine.providerStatus(providers, input, mcpRuntimeRegistry.providerCapability),
          ),
        ),
      [WS_METHODS.mcpRuntimeContexts]: (input) => mcpRuntimeRegistry.listContexts(input),
      [WS_METHODS.mcpRuntimeContextChanges]: (input) =>
        Stream.unwrap(
          Effect.map(mcpRuntimeRegistry.subscribeContexts(input), ({ latest, changes }) =>
            Stream.concat(Stream.make({ type: "snapshot" as const, snapshot: latest }), changes),
          ),
        ),
      [WS_METHODS.mcpRuntimeSnapshot]: (input) => mcpRuntimeRegistry.refresh(input),
      [WS_METHODS.mcpRuntimeChanges]: (input) =>
        Stream.unwrap(
          Effect.map(mcpRuntimeRegistry.subscribe(input), ({ latest, changes }) =>
            Stream.concat(Stream.make({ type: "snapshot" as const, snapshot: latest }), changes),
          ),
        ),
      [WS_METHODS.mcpRuntimeServerDetails]: (input) => mcpRuntimeRegistry.getServerDetails(input),
      [WS_METHODS.mcpRuntimeAction]: (input) => mcpRuntimeRegistry.runAction(input),
      [WS_METHODS.extensionsSubscribe]: (input) => extensions.subscribe(input.threadId),
      [WS_METHODS.extensionsCommand]: (input) => extensions.command(input),
      [WS_METHODS.agentAppsSubscribe]: (_input) => agentApps.changes,
      [WS_METHODS.agentAppsGet]: (input) => agentApps.get(input.id),
      [WS_METHODS.agentAppsSave]: (input) => agentApps.save(input),
      [WS_METHODS.agentAppsDelete]: (input) =>
        agentArchive.prepareRemoval(input.id).pipe(Effect.andThen(agentApps.delete(input.id))),
      [WS_METHODS.agentAppsSetCredential]: (input) => agentApps.setCredential(input),
      [WS_METHODS.agentAppsClearCredential]: (input) => agentApps.clearCredential(input),
      [WS_METHODS.agentAppsListFiles]: (input) =>
        agentApps.listFiles(input.id).pipe(Effect.map((files) => ({ files }))),
      [WS_METHODS.agentAppsUploadFile]: (input) => agentApps.uploadFile(input),
      [WS_METHODS.agentAppsReadFileText]: (input) => agentApps.readFileText(input),
      [WS_METHODS.agentAppsDeleteFile]: (input) => agentApps.deleteFile(input),
      [WS_METHODS.agentAppsRequest]: (input) => agentApps.request(input),
      [WS_METHODS.agentAppsPrepareUpload]: (input) => agentApps.prepareUpload(input),
      [WS_METHODS.agentAppsPrepareDownload]: (input) => agentApps.prepareDownload(input),
      [WS_METHODS.agentAppsPrepareExport]: (input) => agentApps.prepareExport(input),
      [WS_METHODS.agentAppsImportContents]: (input) => agentApps.importContents(input),
      [WS_METHODS.agentAppsSetPreferences]: (input) => agentApps.setPreferences(input),
      [WS_METHODS.agentAppsCancelAgent]: (input) => agentApps.cancelAgent(input),
      [WS_METHODS.agentAppsStartAgent]: (input) =>
        agentApps
          .startAgent(input)
          .pipe(Effect.provideService(AgentAppThreads.AgentAppThreads, agentAppThreads)),
      [WS_METHODS.agentAppsAgentStatus]: (input) =>
        agentApps
          .agentStatus(input)
          .pipe(Effect.provideService(AgentAppThreads.AgentAppThreads, agentAppThreads)),
      [WS_METHODS.agentAppsListRecords]: (input) =>
        agentApps.listRecords(input).pipe(Effect.map((records) => ({ records }))),
      [WS_METHODS.agentAppsSaveRecord]: (input) => agentApps.saveRecord(input),
      [WS_METHODS.agentAppsDeleteRecord]: (input) => agentApps.deleteRecord(input),
      [WS_METHODS.agentAppsDataInfo]: (input) => agentApps.dataInfo(input.id),
      [WS_METHODS.agentAppsClearData]: (input) =>
        agentArchive.prepareRemoval(input.id).pipe(Effect.andThen(agentApps.clearData(input.id))),
      [WS_METHODS.agentAppsArchiveQuery]: (input) => agentArchive.query(input),
      [WS_METHODS.agentAppsArchiveCommand]: (input) => agentArchive.command(input),
      [WS_METHODS.vaultSubscribeStatus]: (_input) => onePasswordVault.status,
      [WS_METHODS.vaultSearch]: (input) => onePasswordVault.search(input),
      [WS_METHODS.vaultReadItem]: (input) => onePasswordVault.readItem(input),
      [WS_METHODS.vaultReveal]: (input) => onePasswordVault.reveal(input),
      [WS_METHODS.vaultReload]: (_input) => onePasswordVault.reload,
      [WS_METHODS.toolsAdoptMcpServer]: (input) =>
        adoptMcpServer(input).pipe(Effect.provide(adoptionContext)),
    });
  }),
);
