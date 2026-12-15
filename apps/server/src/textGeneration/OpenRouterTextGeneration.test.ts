import { describe, expect, it } from "@effect/vitest";
import {
  type OpenRouterSettings,
  ProjectId,
  ProviderInstanceId,
  TextGenerationError,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import {
  makeOpenRouterTextGeneration,
  type OpenRouterTextCompletion,
} from "./OpenRouterTextGeneration.ts";

const SETTINGS = {
  enabled: true,
  protocol: "chat-completions",
  defaultModel: "openai/gpt-5.5",
  customModels: [],
  contextCompression: false,
  routingMode: "openrouter-default",
  providerOrder: [],
  routingSort: "price",
  allowFallbacks: "inherit",
  dataCollection: "inherit",
  requireZdr: false,
} as const satisfies OpenRouterSettings;

const selection = {
  instanceId: ProviderInstanceId.make("openrouter"),
  model: "anthropic/claude-sonnet-4",
  options: [{ id: "reasoningEffort", value: "high" }],
} as const;

describe("OpenRouterTextGeneration", () => {
  it.effect("uses the selected model for structured text generation", () =>
    Effect.gen(function* () {
      const requests: Array<Parameters<OpenRouterTextCompletion>[0]> = [];
      const complete: OpenRouterTextCompletion = (request) =>
        Effect.sync(() => {
          requests.push(request);
          return { text: '{"title":"  Native OpenRouter  "}' };
        });
      const textGeneration = makeOpenRouterTextGeneration(SETTINGS, complete);

      const result = yield* textGeneration.generateThreadTitle({
        cwd: "/workspace",
        message: "Implement OpenRouter",
        attachments: [],
        modelSelection: selection,
      });

      expect(result).toEqual({ title: "Native OpenRouter" });
      expect(requests).toHaveLength(1);
      expect(requests[0]).toMatchObject({
        model: "anthropic/claude-sonnet-4",
        reasoningEffort: "high",
      });
      expect(requests[0]?.instructions).toContain("exactly one JSON object");
    }),
  );

  it.effect("answers app jobs with the model's reply as it is, bare JSON or prose", () =>
    Effect.gen(function* () {
      const replies = ['{"sum": 5}', "Five."];
      const requests: Array<Parameters<OpenRouterTextCompletion>[0]> = [];
      const textGeneration = makeOpenRouterTextGeneration(SETTINGS, (request) =>
        Effect.sync(() => {
          requests.push(request);
          return { text: replies[requests.length - 1] ?? "" };
        }),
      );
      const job = {
        cwd: "/tmp/job",
        projectId: ProjectId.make("project"),
        modelSelection: selection,
        prompt: "Add 2 and 3.",
      };

      expect(yield* textGeneration.runAgentApp!(job)).toBe('{"sum": 5}');
      expect(yield* textGeneration.runAgentApp!(job)).toBe("Five.");
      expect(yield* Effect.flip(textGeneration.runAgentApp!(job))).toMatchObject({
        operation: "runAgentApp",
      });
      expect(requests[0]?.prompt).toBe("Add 2 and 3.");
      expect(requests[0]?.instructions).not.toContain("JSON");
    }),
  );

  it.effect("uses the selected model and shared prompted schema for decisions", () =>
    Effect.gen(function* () {
      const requests: Array<Parameters<OpenRouterTextCompletion>[0]> = [];
      const textGeneration = makeOpenRouterTextGeneration(SETTINGS, (request) =>
        Effect.sync(() => {
          requests.push(request);
          return { text: '{"answers":{"context":{"choice":"include"}}}' };
        }),
      );
      const provider = textGeneration.decisionGeneration;
      if (provider === undefined) return yield* Effect.die("missing prompted decision provider");

      const result = yield* provider.decide({
        cwd: "/workspace",
        modelSelection: selection,
        state: "Repository state",
        questions: {
          context: {
            instructions: "Choose whether to include context.",
            criteria: { include: "Useful", skip: "Not useful" },
          },
        },
      });

      expect(result).toEqual({
        model: "anthropic/claude-sonnet-4",
        answers: { context: { choice: "include" } },
      });
      expect(requests).toHaveLength(1);
      expect(requests[0]).toMatchObject({
        model: "anthropic/claude-sonnet-4",
        reasoningEffort: "high",
      });
      expect(requests[0]?.prompt).toContain("<t3code_decision_call>");
      expect(requests[0]?.prompt).toContain("Repository state");
    }),
  );

  it.effect("blocks text generation while the selected model is missing", () =>
    Effect.gen(function* () {
      let calls = 0;
      const textGeneration = makeOpenRouterTextGeneration(SETTINGS, () =>
        Effect.sync(() => {
          calls++;
          return { text: "{}" };
        }),
      );

      const error = yield* Effect.flip(
        textGeneration.generateThreadTitle({
          cwd: "/workspace",
          message: "Blocked",
          attachments: [],
          modelSelection: { ...selection, model: "" },
        }),
      );

      expect(error).toBeInstanceOf(TextGenerationError);
      expect(error.detail).toContain("OpenRouter model");
      expect(calls).toBe(0);
    }),
  );

  it.effect("blocks text generation when the selected model left the live catalog", () =>
    Effect.gen(function* () {
      let calls = 0;
      const textGeneration = makeOpenRouterTextGeneration(
        SETTINGS,
        () =>
          Effect.sync(() => {
            calls++;
            return { text: "{}" };
          }),
        {
          isModelAvailable: (model) => {
            expect(model).toBe("anthropic/claude-sonnet-4");
            return Effect.succeed(false);
          },
        },
      );

      const error = yield* Effect.flip(
        textGeneration.generateThreadTitle({
          cwd: "/workspace",
          message: "Blocked",
          attachments: [],
          modelSelection: selection,
        }),
      );

      expect(error).toBeInstanceOf(TextGenerationError);
      expect(error.detail).toContain("selected OpenRouter model");
      expect(calls).toBe(0);
    }),
  );

  it.effect("maps transport and schema failures without retaining provider payloads", () =>
    Effect.gen(function* () {
      const secret = "sk-or-secret-should-not-escape";
      const complete: OpenRouterTextCompletion = () =>
        Effect.fail(new TextCompletionTestError({ message: `upstream included ${secret}` }));
      const textGeneration = makeOpenRouterTextGeneration(SETTINGS, complete);

      const error = yield* Effect.flip(
        textGeneration.generateThreadTitle({
          cwd: "/workspace",
          message: "Failure",
          attachments: [],
          modelSelection: selection,
        }),
      );

      expect(error.detail).toBe("OpenRouter text generation request failed.");
      // A schema encoder could hide leaked properties by stripping unknown fields.
      expect(JSON.stringify(error)).not.toContain(secret);
    }),
  );
});

class TextCompletionTestError extends Schema.TaggedError<TextCompletionTestError>()(
  "TextCompletionTestError",
  { message: Schema.String },
) {}
