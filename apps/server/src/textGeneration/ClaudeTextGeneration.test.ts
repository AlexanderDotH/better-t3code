import * as NodeServices from "@effect/platform-node/NodeServices";
import { it } from "@effect/vitest";
import { ClaudeSettings, ProjectId, ProviderInstanceId } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { createModelSelection } from "@t3tools/shared/model";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { expect } from "vite-plus/test";
import type { ClaudeGatewayModelProfile } from "../provider/Drivers/ClaudeGatewayCatalog.ts";

import { sanitizeThreadTitle } from "@t3tools/provider-core/server/textGenerationUtils";
import { writeFakeCli } from "@t3tools/provider-testing/fakeCli";
import * as ServerConfig from "../config.ts";
import {
  SYNTHETIC_CLAUDE_CAPABLE_MODEL,
  SYNTHETIC_CLAUDE_MODEL_CATALOG,
  SYNTHETIC_CLAUDE_STANDARD_MODEL,
} from "../provider/ClaudeModelCatalog.testFixtures.ts";
import { processProbeSource } from "../testUtils/processProbe.ts";
import { makeClaudeTextGeneration } from "./ClaudeTextGeneration.ts";
const decodeClaudeSettings = Schema.decodeSync(ClaudeSettings);

const layerClaudeTextGenerationTest = ServerConfig.ServerConfig.layerTest(process.cwd(), {
  prefix: "t3code-claude-text-generation-test-",
}).pipe(Layer.provideMerge(NodeServices.layer));

// The stub behaviour lives in Node so the same implementation runs on Windows,
// where a shebang file is not executable and would fall through to the real
// Claude CLI on PATH; `writeFakeCli` picks the launcher shape per host.
function makeFakeClaudeBinary(dir: string, lifecyclePort?: number) {
  return Effect.gen(function* () {
    const path = yield* Path.Path;
    const fs = yield* FileSystem.FileSystem;
    const platform = yield* HostProcess.Platform;
    const binDir = path.join(dir, "bin");
    const fixturePath = yield* path.fromFileUrl(
      new URL("./testing/ClaudeTextGeneration.fixture.mjs", import.meta.url),
    );
    const source = yield* fs.readFileString(fixturePath);
    writeFakeCli({
      directory: binDir,
      name: "claude",
      platform,
      source:
        lifecyclePort === undefined
          ? source
          : `process.on("SIGTERM", () => {}); ${processProbeSource(lifecyclePort)}`,
    });
    return binDir;
  });
}

function withFakeClaudeEnv<A, E, R>(
  input: {
    output: string;
    rejectsNoSessionPersistence?: boolean;
    lifecyclePort?: number;
    exitCode?: number;
    stderr?: string;
    argsMustContain?: string;
    expectedTools?: string;
    argsMustNotContain?: string;
    stdinMustContain?: string;
    imageRejection?: string;
    imageAttemptLog?: string;
    configDirMustBe?: string;
    cwdMustNotBe?: string;
    settingsLog?: string;
    claudeConfig?: Partial<ClaudeSettings>;
    gatewayProfile?: ClaudeGatewayModelProfile;
  },
  effectFn: (
    textGeneration: Effect.Success<ReturnType<typeof makeClaudeTextGeneration>>,
  ) => Effect.Effect<A, E, R>,
) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const tempDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3code-claude-text-" });
    const binDir = yield* makeFakeClaudeBinary(tempDir, input.lifecyclePort);
    const pathDelimiter = (yield* HostProcess.isWindows) ? ";" : ":";
    const hostEnv = yield* HostProcess.Environment;
    const fakeClaudeEnv: Record<string, string | undefined> = {
      T3_FAKE_CLAUDE_OUTPUT: input.output,
      T3_FAKE_CLAUDE_REJECTS_NO_SESSION_PERSISTENCE: input.rejectsNoSessionPersistence
        ? "1"
        : undefined,
      T3_FAKE_CLAUDE_EXIT_CODE: input.exitCode === undefined ? undefined : String(input.exitCode),
      T3_FAKE_CLAUDE_STDERR: input.stderr,
      T3_FAKE_CLAUDE_EXPECTED_TOOLS: input.expectedTools,
      T3_FAKE_CLAUDE_ARGS_MUST_CONTAIN: input.argsMustContain,
      T3_FAKE_CLAUDE_ARGS_MUST_NOT_CONTAIN: input.argsMustNotContain,
      T3_FAKE_CLAUDE_STDIN_MUST_CONTAIN: input.stdinMustContain,
      T3_FAKE_CLAUDE_IMAGE_REJECTION: input.imageRejection,
      T3_FAKE_CLAUDE_IMAGE_ATTEMPT_LOG: input.imageAttemptLog,
      T3_FAKE_CLAUDE_CWD_MUST_NOT_BE: input.cwdMustNotBe,
      T3_FAKE_CLAUDE_SETTINGS_LOG: input.settingsLog,
      T3_FAKE_CLAUDE_CONFIG_DIR_MUST_BE: input.configDirMustBe,
    };
    const environment: NodeJS.ProcessEnv = {
      ...Object.fromEntries(
        Object.entries(hostEnv).filter(([name]) => !name.startsWith("T3_FAKE_CLAUDE_")),
      ),
      ...Object.fromEntries(
        Object.entries(fakeClaudeEnv).filter(([, value]) => value !== undefined),
      ),
      PATH: `${binDir}${pathDelimiter}${hostEnv.PATH ?? ""}`,
    };

    const config = decodeClaudeSettings(input.claudeConfig ?? {});
    const textGeneration = yield* makeClaudeTextGeneration(
      config,
      environment,
      Effect.succeed(SYNTHETIC_CLAUDE_MODEL_CATALOG),
    );
    return yield* effectFn(textGeneration);
  }).pipe(Effect.scoped);
}

const reviewGuideInput = {
  number: 12,
  title: "Review a change",
  description: "",
  baseBranch: "main",
  baseCommit: "base",
  settledReview: "",
  modelSelection: createModelSelection(
    ProviderInstanceId.make("claudeAgent"),
    SYNTHETIC_CLAUDE_CAPABLE_MODEL,
  ),
};

it.layer(layerClaudeTextGenerationTest)("ClaudeTextGeneration", (it) => {
  it.effect("restricts app jobs to web search and requires no session persistence", () =>
    withFakeClaudeEnv(
      {
        output: JSON.stringify({ structured_output: { text: "answer" } }),
        expectedTools: "WebSearch",
        argsMustContain: "--allowedTools WebSearch",
      },
      (generation) =>
        Effect.gen(function* () {
          const result = yield* generation.runAgentApp({
            cwd: process.cwd(),
            projectId: ProjectId.make("app-project"),
            prompt: "Research",
            modelSelection: reviewGuideInput.modelSelection,
          });
          expect(result).toBe("answer");
        }),
    ),
  );
  it.effect("gives an app job no tools without web search", () =>
    withFakeClaudeEnv(
      {
        output: JSON.stringify({ structured_output: { text: "answer" } }),
        expectedTools: "",
        argsMustNotContain: "WebSearch",
      },
      (generation) =>
        Effect.gen(function* () {
          const input = {
            cwd: process.cwd(),
            projectId: ProjectId.make("app-project"),
            prompt: "Describe",
            modelSelection: reviewGuideInput.modelSelection,
            webSearch: false,
          };
          expect(yield* generation.runAgentApp(input)).toBe("answer");
        }),
    ),
  );
  it.effect.each([
    { failure: "pictures it cannot read", status: undefined, reason: "images-unsupported" },
    { failure: "a used up plan", status: 429, reason: "rate-limited" },
    { failure: "an unknown model", status: 404, reason: "model-unavailable" },
    { failure: "a missing sign-in", status: 401, reason: "entitlement" },
  ])("sends an app job's pictures and says when it stopped at $failure", ({ reason, status }) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped({ prefix: "t3code-claude-app-pictures-" });
      const picture = path.join(root, "picture.png");
      yield* fs.writeFileString(picture, "picture");
      const refused = yield* withFakeClaudeEnv(
        status === undefined
          ? {
              // A second run without the pictures would get this answer.
              output: JSON.stringify({ structured_output: { text: "answer" } }),
              imageRejection: "This model does not support image input.",
            }
          : {
              output: JSON.stringify({
                type: "result",
                is_error: true,
                api_error_status: status,
                result: "Refused",
              }),
              exitCode: 1,
              stdinMustContain: '"type":"image"',
            },
        (generation) =>
          generation
            .runAgentApp({
              cwd: process.cwd(),
              projectId: ProjectId.make("app-project"),
              prompt: "Describe",
              modelSelection: reviewGuideInput.modelSelection,
              webSearch: false,
              imagePaths: [picture],
            })
            .pipe(Effect.flip),
      );
      expect(refused.reason).toBe(reason);
    }),
  );
  it.effect("gives a review guide the user's settings without their pre-approved tools", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped({ prefix: "t3code-claude-guide-" });
      const home = path.join(root, "home");
      yield* fs.makeDirectory(home);
      yield* fs.writeFileString(
        path.join(home, "settings.json"),
        JSON.stringify({
          env: { ENDPOINT: "user", SHARED: "user" },
          permissions: { allow: ["Bash(touch:*)"], deny: ["Read(./private/**)"] },
        }),
      );
      const settingsLog = path.join(root, "settings.json");
      const launchSettings = JSON.stringify({
        env: { SHARED: "launch" },
        permissions: { allow: ["Bash(npm test:*)"], deny: ["Read(./keys/**)"] },
      });
      yield* withFakeClaudeEnv(
        {
          output: JSON.stringify({ structured_output: { stops: [] } }),
          // The CLI loads no settings file of its own.
          argsMustContain: "--setting-sources  --disable-slash-commands",
          argsMustNotContain: "ENDPOINT",
          expectedTools: "Read,Grep,Glob,Bash",
          settingsLog,
          claudeConfig: { homePath: home, launchArgs: `--settings '${launchSettings}'` },
        },
        (textGeneration) =>
          textGeneration.generateReviewGuide({
            ...reviewGuideInput,
            cwd: process.cwd(),
            projectCwd: process.cwd(),
          }),
      );
      expect(JSON.parse(yield* fs.readFileString(settingsLog))).toEqual({
        env: { ENDPOINT: "user", SHARED: "launch" },
        permissions: { deny: ["Read(./private/**)", "Read(./keys/**)"] },
        disableAllHooks: true,
      });
    }),
  );

  it.effect(
    "generates thread titles outside the project with tools, skills, and hooks disabled",
    () =>
      withFakeClaudeEnv(
        {
          output: JSON.stringify({
            structured_output: {
              title:
                '  "Reconnect failures after restart because the session state does not recover"  ',
            },
          }),
          cwdMustNotBe: process.cwd(),
          stdinMustContain: "/call-script",
        },
        (textGeneration) =>
          Effect.gen(function* () {
            const generated = yield* textGeneration.generateThreadTitle({
              cwd: process.cwd(),
              message: "/call-script",
              modelSelection: {
                instanceId: ProviderInstanceId.make("claudeAgent"),
                model: SYNTHETIC_CLAUDE_STANDARD_MODEL,
              },
            });

            expect(generated.title).toBe(
              sanitizeThreadTitle(
                '"Reconnect failures after restart because the session state does not recover"',
              ),
            );
          }),
      ),
  );

  it.effect.each([
    // A rejection of this request's images says nothing about the model.
    {
      rejection:
        "At least one of the image dimensions exceed max allowed size for many-image requests: 2000 pixels",
      imageAttempts: 2,
    },
  ])("still generates text when images are rejected: $rejection", ({ rejection, imageAttempts }) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const logDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3code-claude-image-log-" });
      const imageAttemptLog = path.join(logDir, "image-attempts.log");
      return yield* withFakeClaudeEnv(
        {
          output: JSON.stringify({ structured_output: { branch: "fix/login-button" } }),
          imageRejection: rejection,
          imageAttemptLog,
        },
        (textGeneration) =>
          Effect.gen(function* () {
            const { attachmentsDir } = yield* ServerConfig.ServerConfig;
            const attachmentId = "thread-1-claude-text-only-attachment";
            const imagePath = path.join(attachmentsDir, `${attachmentId}.png`);
            yield* fs.makeDirectory(attachmentsDir, { recursive: true });
            yield* fs.writeFile(imagePath, Buffer.from("hello"));
            const generate = textGeneration.generateBranchName({
              cwd: process.cwd(),
              message: "fix this",
              attachments: [
                {
                  type: "image",
                  id: attachmentId,
                  name: "screen.png",
                  mimeType: "image/png",
                  sizeBytes: 5,
                },
              ],
              modelSelection: {
                instanceId: ProviderInstanceId.make("claudeAgent"),
                model: SYNTHETIC_CLAUDE_STANDARD_MODEL,
              },
            });

            const [first, second] = yield* Effect.all([generate, generate]).pipe(
              Effect.ensuring(fs.remove(imagePath).pipe(Effect.ignore)),
            );

            expect(first.branch).toBe("fix/login-button");
            expect(second.branch).toBe("fix/login-button");
            const attempts = yield* fs.readFileString(imageAttemptLog);
            expect(attempts.trim().split("\n")).toHaveLength(imageAttempts);
          }),
      );
    }).pipe(Effect.scoped),
  );

  it.effect("translates transcripts through Claude structured output", () =>
    withFakeClaudeEnv(
      {
        output: JSON.stringify({
          structured_output: {
            text: "  Update `useThreadOutbox` without changing `drainQueue`.  ",
          },
        }),
        stdinMustContain: "Actualiza `useThreadOutbox` sin cambiar `drainQueue`.",
      },
      (textGeneration) =>
        Effect.gen(function* () {
          const generated = yield* textGeneration.translateTranscriptToEnglish({
            cwd: process.cwd(),
            text: "Actualiza `useThreadOutbox` sin cambiar `drainQueue`.",
            modelSelection: createModelSelection(
              ProviderInstanceId.make("claudeAgent"),
              "claude-sonnet-4-6",
            ),
          });

          expect(generated).toEqual({
            text: "Update `useThreadOutbox` without changing `drainQueue`.",
          });
        }),
    ),
  );

  it.effect("improves prompts through Claude without changing their language", () =>
    withFakeClaudeEnv(
      {
        output: JSON.stringify({
          structured_output: {
            text: "  Corrige `reconnectSession` sin cambiar el contrato RPC.  ",
          },
        }),
        stdinMustContain: "corrige reconnectSession no cambies contrato RPC",
      },
      (textGeneration) =>
        Effect.gen(function* () {
          const generated = yield* textGeneration.improvePrompt({
            cwd: process.cwd(),
            text: "corrige reconnectSession no cambies contrato RPC",
            modelSelection: createModelSelection(
              ProviderInstanceId.make("claudeAgent"),
              "claude-sonnet-4-6",
            ),
          });

          expect(generated).toEqual({
            text: "Corrige `reconnectSession` sin cambiar el contrato RPC.",
          });
        }),
    ),
  );

  it.effect("reviews plan parallelism through Claude structured output", () =>
    withFakeClaudeEnv(
      {
        output: JSON.stringify({
          structured_output: { recommendedSubagents: 6 },
        }),
        stdinMustContain: "between 2 and 10",
      },
      (textGeneration) =>
        Effect.gen(function* () {
          const generated = yield* textGeneration.reviewPlanParallelism({
            cwd: process.cwd(),
            planMarkdown: "## Contracts\nAdd schemas.\n\n## Server\nAdd routing.",
            maxSubagents: 10,
            modelSelection: createModelSelection(
              ProviderInstanceId.make("claudeAgent"),
              "claude-fable-5",
            ),
          });

          expect(generated).toEqual({ recommendedSubagents: 6 });
        }),
    ),
  );

  it.effect("plans Fetch exploration with the exact Claude traits and provider budget", () =>
    withFakeClaudeEnv(
      {
        output: JSON.stringify({
          structured_output: {
            decision: "run",
            workers: [{ scope: "Contracts", questions: ["Which contracts cross the wire?"] }],
          },
        }),
        stdinMustContain: "between 1 and 9 workers",
        argsMustContain: "--permission-mode dontAsk",
        argsMustNotContain: "--dangerously-skip-permissions",
      },
      (textGeneration) =>
        Effect.gen(function* () {
          const generated = yield* textGeneration.planFetchExploration({
            cwd: process.cwd(),
            userRequest: "Trace Fetch contracts.",
            repositoryOrientation: "Top-level areas: packages/contracts",
            maxRecommendedWorkers: 9,
            modelSelection: createModelSelection(
              ProviderInstanceId.make("claudeAgent"),
              "claude-opus-4-6",
              [{ id: "effort", value: "high" }],
            ),
          });

          expect(generated).toEqual({
            decision: "run",
            workers: [{ scope: "Contracts", questions: ["Which contracts cross the wire?"] }],
          });
        }),
    ),
  );

  it.effect("runs Claude text generation with the configured CLAUDE_CONFIG_DIR", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const claudeConfigDir = path.join(process.cwd(), ".claude-work-test");
      return yield* withFakeClaudeEnv(
        {
          output: JSON.stringify({
            structured_output: {
              title: "Use Claude home",
            },
          }),
          configDirMustBe: claudeConfigDir,
          claudeConfig: { homePath: claudeConfigDir },
        },
        (textGeneration) =>
          Effect.gen(function* () {
            const generated = yield* textGeneration.generateThreadTitle({
              cwd: process.cwd(),
              message: "thread title",
              modelSelection: {
                instanceId: ProviderInstanceId.make("claudeAgent"),
                model: SYNTHETIC_CLAUDE_STANDARD_MODEL,
              },
            });

            expect(generated.title).toBe(sanitizeThreadTitle("Use Claude home"));
          }),
      );
    }),
  );

  it.effect("passes --settings from the instance launch args to Claude text generation", () =>
    withFakeClaudeEnv(
      {
        output: JSON.stringify({
          structured_output: {
            title: "Use instance settings",
          },
        }),
        argsMustContain: `"env":{"ANTHROPIC_VERTEX_PROJECT_ID":"vertex-project-a"}`,
        claudeConfig: {
          launchArgs: `--settings '{"env":{"ANTHROPIC_VERTEX_PROJECT_ID":"vertex-project-a"}}'`,
        },
      },
      (textGeneration) =>
        Effect.gen(function* () {
          const generated = yield* textGeneration.generateThreadTitle({
            cwd: process.cwd(),
            message: "thread title",
            modelSelection: {
              instanceId: ProviderInstanceId.make("claudeAgent"),
              model: SYNTHETIC_CLAUDE_STANDARD_MODEL,
            },
          });

          expect(generated.title).toBe(sanitizeThreadTitle("Use instance settings"));
        }),
    ),
  );

  it.effect.each([{ previousTitle: undefined, label: "generating" }])(
    "reads the result from verbose Claude output when $label a title",
    ({ previousTitle }) =>
      withFakeClaudeEnv(
        {
          output: JSON.stringify([
            { type: "system", subtype: "init" },
            { type: "assistant", message: { content: [] } },
            { type: "user", message: { content: [] } },
            { type: "rate_limit_event" },
            {
              type: "result",
              subtype: "success",
              result: '{"title":"Refresh ev-stg APP ASG Instances"}',
              structured_output: { title: "Refresh ev-stg APP ASG Instances" },
            },
          ]),
        },
        (textGeneration) =>
          Effect.gen(function* () {
            const generated = yield* textGeneration.generateThreadTitle({
              cwd: process.cwd(),
              message: "Refresh ev-stg APP ASG instances",
              previousTitle,
              modelSelection: {
                instanceId: ProviderInstanceId.make("claudeAgent"),
                model: SYNTHETIC_CLAUDE_STANDARD_MODEL,
              },
            });

            expect(generated.title).toBe("Refresh ev-stg APP ASG Instances");
          }),
      ),
  );

  const apiError = "API Error: 400 Model blocked by guardrail: 4 endpoints excluded";
  const wrapperNotice = "Using the OpenRouter credential from the global credential file.";
  it.effect.each([
    [
      "the stdout error over a stderr notice",
      JSON.stringify({ is_error: true, api_error_status: 400, result: apiError }),
      apiError,
    ],
  ] as const)("reports %s when the Claude CLI fails", ([, output, expected]) =>
    withFakeClaudeEnv({ output, stderr: wrapperNotice, exitCode: 1 }, (textGeneration) =>
      Effect.gen(function* () {
        const error = yield* Effect.flip(
          textGeneration.generateThreadTitle({
            cwd: process.cwd(),
            message: "Name this thread",
            modelSelection: {
              instanceId: ProviderInstanceId.make("claudeAgent"),
              model: SYNTHETIC_CLAUDE_STANDARD_MODEL,
            },
          }),
        );

        expect(error.detail).toBe(`Claude CLI command failed: ${expected}`);
      }),
    ),
  );
});
