// @effect-diagnostics nodeBuiltinImport:off -- Mint opaque model tokens with Node's CSPRNG.
import * as NodeCrypto from "node:crypto";
import { ProjectId } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { HttpServer } from "effect/http";
import * as NetAddress from "effect/net/NetAddress";
import { makeSealer, type SealedValue } from "../secrets/vaultSeal.ts";
import { ServerSettingsService } from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";

export const MODEL_COMPLETE_PATH = "/internal/model/complete";

const DEFAULT_MAX_PROMPT_CHARS = 100_000;
const DEFAULT_DAILY_BUDGET = 200;
const DEFAULT_TIMEOUT_MS = 120_000;

const MAX_ACTIVE_TOKENS = 4096;

export const ExtensionModelErrorCode = Schema.Literals([
  "invalid_token",
  "project_not_allowed",
  "invalid_request",
  "prompt_too_large",
  "budget_exceeded",
  "model_unavailable",
]);
export type ExtensionModelErrorCode = typeof ExtensionModelErrorCode.Type;

export class ExtensionModelGatewayError extends Schema.TaggedError<ExtensionModelGatewayError>()(
  "ExtensionModelGatewayError",
  {
    code: ExtensionModelErrorCode,
    message: Schema.String,
  },
) {}

export interface ExtensionModelIssueInput {
  readonly extension: string;
  readonly digest: string;
  readonly projects: ReadonlyArray<ProjectId>;
}

export interface ExtensionModelCompleteInput {
  readonly projectId: ProjectId;
  readonly prompt: string;
  readonly instructions?: string | undefined;
}

export interface ExtensionModelCompletion {
  readonly text: string;
  readonly model: string;
}

export interface ExtensionModelGatewayOptions {
  readonly now?: (() => number) | undefined;
  readonly maxPromptChars?: number | undefined;
  readonly dailyBudget?: number | undefined;
  readonly timeoutMs?: number | undefined;
}

interface TokenMetadata {
  readonly extension: string;
  readonly digest: string;
  projects: string[];
  day: string;
  calls: number;
}

interface TokenRecord {
  readonly sealed: SealedValue;
}

const hashToken = (token: string) => NodeCrypto.createHash("sha256").update(token).digest("hex");

const dayOf = (now: number) => DateTime.formatIsoDateUtc(DateTime.makeUnsafe(now));

const modelUrl = (address: NetAddress.SocketAddress) => {
  if (!NetAddress.isInetAddress(address)) return `http://127.0.0.1${MODEL_COMPLETE_PATH}`;
  const host = NetAddress.isUnspecified(address.address)
    ? "127.0.0.1"
    : NetAddress.formatUrlHostString(NetAddress.formatIp(address.address));
  return `http://${host}:${address.port}${MODEL_COMPLETE_PATH}`;
};

export class ExtensionModelGateway extends Context.Service<
  ExtensionModelGateway,
  {
    /** Loopback endpoint extensions call with their issued token. */
    readonly url: string;
    /** Mints an opaque token. Only its hash is retained in memory. */
    readonly issue: (input: ExtensionModelIssueInput) => string;
    /** Replaces the projects a token may call for. Unknown tokens are ignored. */
    readonly setProjects: (token: string, projects: ReadonlyArray<ProjectId>) => void;
    readonly revoke: (token: string) => void;
    readonly complete: (
      token: string,
      input: ExtensionModelCompleteInput,
    ) => Effect.Effect<ExtensionModelCompletion, ExtensionModelGatewayError>;
  }
>()("t3/extensions/ModelGateway/ExtensionModelGateway") {}

const make = Effect.fn("make")(function* (options: ExtensionModelGatewayOptions = {}) {
  const textGeneration = yield* TextGeneration.TextGeneration;
  const serverSettings = yield* ServerSettingsService;
  const httpServer = yield* HttpServer.HttpServer;
  const maxPromptChars = options.maxPromptChars ?? DEFAULT_MAX_PROMPT_CHARS;
  const dailyBudget = options.dailyBudget ?? DEFAULT_DAILY_BUDGET;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const records = new Map<string, TokenRecord>();
  // Only the token hash is a lookup key. The scope metadata is sealed in memory, never persisted.
  const sealer = makeSealer();
  const seal = (metadata: TokenMetadata): TokenRecord => ({
    sealed: sealer.seal(JSON.stringify(metadata)),
  });
  const read = (hash: string): TokenMetadata | undefined => {
    const record = records.get(hash);
    if (!record) return undefined;
    try {
      return JSON.parse(sealer.open(record.sealed)) as TokenMetadata;
    } catch {
      records.delete(hash);
      return undefined;
    }
  };
  const write = (hash: string, metadata: TokenMetadata) => {
    records.set(hash, seal(metadata));
  };

  const issue = (input: ExtensionModelIssueInput): string => {
    const token = NodeCrypto.randomBytes(32).toString("base64url");
    if (records.size >= MAX_ACTIVE_TOKENS) {
      const oldest = records.keys().next().value;
      if (oldest !== undefined) records.delete(oldest);
    }
    records.set(
      hashToken(token),
      seal({
        extension: input.extension,
        digest: input.digest,
        projects: [...input.projects],
        day: "",
        calls: 0,
      }),
    );
    return token;
  };

  const setProjects = (token: string, projects: ReadonlyArray<ProjectId>): void => {
    const hash = hashToken(token);
    const metadata = read(hash);
    if (!metadata) return;
    metadata.projects = [...projects];
    write(hash, metadata);
  };

  const revoke = (token: string): void => {
    records.delete(hashToken(token));
  };

  const complete = Effect.fn("ExtensionModelGateway.complete")(function* (
    token: string,
    input: ExtensionModelCompleteInput,
  ) {
    const now = options.now?.() ?? (yield* Clock.currentTimeMillis);
    const hash = typeof token === "string" ? hashToken(token) : "";
    const record = hash ? read(hash) : undefined;
    const promptLength = typeof input.prompt === "string" ? input.prompt.length : 0;
    if (!record) {
      yield* Effect.logInfo("Extension model request", {
        projectId: input.projectId,
        promptChars: promptLength,
        outcome: "invalid_token",
      });
      return yield* new ExtensionModelGatewayError({
        code: "invalid_token",
        message: "A valid model token is required.",
      });
    }
    const audit = (outcome: string, extra?: Record<string, unknown>) =>
      Effect.logInfo("Extension model request", {
        extension: record.extension,
        digest: record.digest,
        projectId: input.projectId,
        promptChars: promptLength,
        outcome,
        ...extra,
      });
    if (!record.projects.includes(input.projectId)) {
      yield* audit("project_not_allowed");
      return yield* new ExtensionModelGatewayError({
        code: "project_not_allowed",
        message: "This project is not allowed to use the model token.",
      });
    }
    if (typeof input.prompt !== "string" || input.prompt.trim().length === 0) {
      yield* audit("invalid_request");
      return yield* new ExtensionModelGatewayError({
        code: "invalid_request",
        message: "A prompt is required.",
      });
    }
    if (
      input.prompt.length > maxPromptChars ||
      (input.instructions !== undefined && input.instructions.length > maxPromptChars)
    ) {
      yield* audit("prompt_too_large");
      return yield* new ExtensionModelGatewayError({
        code: "prompt_too_large",
        message: "The prompt is too long.",
      });
    }
    const day = dayOf(now);
    if (record.day !== day) {
      record.day = day;
      record.calls = 0;
    }
    if (record.calls >= dailyBudget) {
      yield* audit("budget_exceeded");
      return yield* new ExtensionModelGatewayError({
        code: "budget_exceeded",
        message: "The daily model request limit was reached.",
      });
    }
    record.calls += 1;
    write(hash, record);
    const settings = yield* serverSettings.getSettings.pipe(
      Effect.mapError(
        () =>
          new ExtensionModelGatewayError({
            code: "model_unavailable",
            message: "Could not read the model settings.",
          }),
      ),
    );
    // The server's text generation model is the default for extension calls.
    const modelSelection = settings.textGenerationModelSelection;
    const prompt =
      input.instructions === undefined || input.instructions.length === 0
        ? input.prompt
        : `${input.instructions}\n\n${input.prompt}`;
    const run = textGeneration.runAgentApp;
    if (run === undefined) {
      yield* audit("model_error", { model: modelSelection.model, reason: "unavailable" });
      return yield* new ExtensionModelGatewayError({
        code: "model_unavailable",
        message: "This server cannot run extension model requests.",
      });
    }
    const text = yield* run({
      cwd: process.cwd(),
      modelSelection,
      projectId: input.projectId,
      prompt,
      webSearch: false,
      exactModel: true,
    }).pipe(
      Effect.timeout(timeoutMs),
      Effect.catch((error) =>
        Effect.gen(function* () {
          const timedOut = error._tag === "TimeoutError";
          // Provider details may echo the prompt, so log only the failure reason.
          yield* audit(timedOut ? "timeout" : "model_error", {
            model: modelSelection.model,
            ...(error._tag === "TimeoutError" ? {} : { reason: error.reason ?? "error" }),
          });
          return yield* new ExtensionModelGatewayError({
            code: "model_unavailable",
            message: timedOut ? "The model request timed out." : "The model request failed.",
          });
        }),
      ),
    );
    yield* audit("ok", { model: modelSelection.model });
    return { text, model: modelSelection.model };
  });

  return ExtensionModelGateway.of({
    url: modelUrl(httpServer.address),
    issue,
    setProjects,
    revoke,
    complete,
  });
});

export const layer = Layer.effect(ExtensionModelGateway, make());

export const layerWithOptions = (options: ExtensionModelGatewayOptions) =>
  Layer.effect(ExtensionModelGateway, make(options));
