import {
  DEFAULT_PROJECT_MEMORY_CONTEXT_WINDOW_TOKENS,
  type ModelSelection,
  type OrchestrationV2AppThread,
  type ProjectMemoryMode,
  resolveBetterT3FeatureFlag,
} from "@t3tools/contracts";
import { resolveCodexContextWindowTokens } from "@t3tools/shared/model";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import { Extensions } from "../extensions/Extensions.ts";
import { applyProjectAgentInstructionsToProviderInput } from "../projectAgent/ProjectAgentInstructions.ts";
import { hasActiveProjectAgentPeer, isRootThread } from "../projectAgent/projectAgentThreads.ts";
import { projectKnowledgeAgentHint } from "../projectKnowledge/ProjectKnowledgeAgentHint.ts";
import { parseProjectMemoryDocument } from "../projectMemory/ProjectMemoryDocument.ts";
import * as ProjectMemoryStore from "../projectMemory/ProjectMemoryStore.ts";
import * as ServerSettings from "../serverSettings.ts";
import { SkillEngine } from "../skills/Services/SkillEngine.ts";
import * as ProjectionStore from "./ProjectionStore.ts";

/** Providers parse a leading slash themselves, so nothing may be placed before such a prompt. */
export const isProviderCommandText = (text: string, attachmentCount: number) =>
  attachmentCount === 0 && text.trimStart().startsWith("/");

interface TurnPromptInput {
  readonly thread: OrchestrationV2AppThread;
  readonly workspaceRoot: string | undefined;
  readonly modelSelection: ModelSelection;
  readonly text: string;
  readonly attachmentCount: number;
  readonly expandSkills: boolean;
}

interface TurnPrompt {
  readonly text: string;
  readonly projectContext: string | undefined;
  /** Project knowledge hint and project memory. Sent only with the first prompt of a native conversation. */
  readonly memory: string | undefined;
  readonly projectMemoryMode: ProjectMemoryMode | undefined;
}

export class TurnPromptContext extends Context.Service<
  TurnPromptContext,
  { readonly prepare: (input: TurnPromptInput) => Effect.Effect<TurnPrompt> }
>()("t3/orchestration-v2/TurnPromptContext") {}

const make = Effect.gen(function* () {
  const extensions = Option.getOrUndefined(yield* Effect.serviceOption(Extensions));
  const skills = yield* SkillEngine;
  const memoryStore = yield* ProjectMemoryStore.ProjectMemoryStore;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const projections = yield* ProjectionStore.ProjectionStoreV2;

  // Every source is optional context: a broken one must not fail the user's turn.
  const orElse =
    <A>(message: string, input: TurnPromptInput, fallback: A) =>
    <E, R>(effect: Effect.Effect<A, E, R>) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Cause.hasInterruptsOnly(cause)
            ? Effect.interrupt
            : Effect.logWarning(message, { threadId: input.thread.id, cause }).pipe(
                Effect.as(fallback),
              ),
        ),
      );

  const readMemory = Effect.fn("TurnPromptContext.readMemory")(function* (
    input: TurnPromptInput,
    root: boolean,
  ) {
    if (input.workspaceRoot === undefined) return { mode: undefined, memory: undefined };
    const projectId = input.thread.projectId;
    const scope = {
      projectId,
      workspaceRoot: input.workspaceRoot,
      threadId: input.thread.id,
      actor: root ? ("root" as const) : ("child" as const),
    };
    if (!root) {
      const { settings } = yield* memoryStore.getSettings(scope, { projectId });
      return { mode: settings.memoryMode, memory: undefined };
    }
    const read = yield* memoryStore.read(scope, {
      projectId,
      query: input.text,
      contextWindowTokens:
        resolveCodexContextWindowTokens(input.modelSelection) ??
        DEFAULT_PROJECT_MEMORY_CONTEXT_WINDOW_TOKENS,
    });
    return {
      mode: read.mode,
      memory:
        read.entries.length === 0
          ? undefined
          : `<t3code_project_memory>\n${read.markdown.trim()}\n</t3code_project_memory>`,
    };
  });

  const readKnowledgeHint = Effect.fn("TurnPromptContext.readKnowledgeHint")(function* (
    input: TurnPromptInput,
    workspaceRoot: string,
  ) {
    const projectId = input.thread.projectId;
    const view = yield* memoryStore.view(
      { projectId, workspaceRoot, threadId: input.thread.id, actor: "root" },
      { projectId },
    );
    const active = view.status === "active";
    return projectKnowledgeAgentHint({
      notes: active
        ? parseProjectMemoryDocument(view.rawMarkdown)
            .filter((entry) => entry.section === "code-map")
            .map((entry) => ({ key: entry.key, paths: entry.paths ?? [] }))
        : [],
      canSaveNotes: active && view.settings.allowAgentWrites,
    });
  });

  const prepare: TurnPromptContext["Service"]["prepare"] = Effect.fn("TurnPromptContext.prepare")(
    function* (input) {
      const root = isRootThread(input.thread);
      const settings = Option.getOrUndefined(yield* serverSettings.getSettings.pipe(Effect.option));
      const coordinationEnabled =
        root &&
        settings !== undefined &&
        resolveBetterT3FeatureFlag(settings.betterT3Environment, "agent.projectCoordination");
      const knowledgeEnabled =
        root &&
        settings !== undefined &&
        resolveBetterT3FeatureFlag(settings.betterT3Environment, "knowledge.graph");
      const [expanded, memory, knowledge, peerActive, extensionContext] = yield* Effect.all(
        [
          input.expandSkills
            ? skills
                .rewritePromptForProvider({
                  providerInstanceId: input.modelSelection.instanceId,
                  projectId: input.thread.projectId,
                  toolOverrides: input.thread.toolOverrides,
                  projectCwd: input.workspaceRoot,
                  prompt: input.text,
                })
                .pipe(orElse("Could not expand skills for a turn.", input, input.text))
            : Effect.succeed(input.text),
          readMemory(input, root).pipe(
            orElse<{
              readonly mode: ProjectMemoryMode | undefined;
              readonly memory: string | undefined;
            }>("Could not read project memory for a turn.", input, {
              mode: undefined,
              memory: undefined,
            }),
          ),
          knowledgeEnabled && input.workspaceRoot !== undefined
            ? readKnowledgeHint(input, input.workspaceRoot).pipe(
                // Without the notes the agent should still know that it can search.
                orElse<string | undefined>(
                  "Could not read project notes for a turn.",
                  input,
                  projectKnowledgeAgentHint({ notes: [], canSaveNotes: false }),
                ),
              )
            : Effect.undefined,
          coordinationEnabled
            ? projections.getShellSnapshot({ projectId: input.thread.projectId }).pipe(
                Effect.map(({ threads }) => hasActiveProjectAgentPeer(input.thread.id, threads)),
                orElse("Could not read project agents for a turn.", input, false),
              )
            : Effect.succeed(false),
          extensions && !isProviderCommandText(input.text, input.attachmentCount)
            ? extensions.context(input.thread.id)
            : Effect.succeed(""),
        ],
        { concurrency: "unbounded" },
      );
      const context = extensionContext
        ? "<extension_data>\n" + extensionContext.replaceAll("<", "\\u003c") + "\n</extension_data>"
        : undefined;
      const firstPromptContext =
        [knowledge, memory.memory].filter((part) => part !== undefined).join("\n\n") || undefined;
      if (!peerActive || isProviderCommandText(expanded, input.attachmentCount))
        return {
          text: expanded,
          projectContext: context,
          memory: firstPromptContext,
          projectMemoryMode: memory.mode,
        };
      const coordinated = applyProjectAgentInstructionsToProviderInput({ providerInput: expanded });
      if (coordinated.outcome === "omitted")
        yield* Effect.logWarning("Project-agent coordination instructions omitted from a turn.", {
          threadId: input.thread.id,
        });
      return {
        text: coordinated.providerInput ?? expanded,
        projectContext: context,
        memory: firstPromptContext,
        projectMemoryMode: memory.mode,
      };
    },
  );

  return TurnPromptContext.of({ prepare });
});

export const layer = Layer.effect(TurnPromptContext, make);
