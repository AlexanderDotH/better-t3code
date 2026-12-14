import { ProviderSpeechError } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { HttpClientRequest } from "effect/http";

import {
  CHATGPT_TRANSCRIBE_URL,
  readTranscript,
  recordingForm,
  sendRecording,
} from "../speech/providerRecording.ts";
import type { makeCodexAppServerHelper } from "./CodexProvider.ts";

type CodexAppServerHelper = Effect.Success<ReturnType<typeof makeCodexAppServerHelper>>;

const decodeAccessTokenClaims = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      "https://api.openai.com/auth": Schema.Struct({ chatgpt_account_id: Schema.String }),
    }),
  ),
);

function chatGptAccountId(accessToken: string) {
  const claims = Buffer.from(accessToken.split(".")[1] ?? "", "base64url").toString("utf8");
  return Option.getOrNull(decodeAccessTokenClaims(claims))?.["https://api.openai.com/auth"]
    .chatgpt_account_id;
}

/**
 * Transcribes a recording the way the Codex app does: on the ChatGPT account its CLI is signed in
 * with. Codex keeps and renews that sign-in, so the token is asked for each time and never stored.
 */
export const transcribeWithCodexLogin = Effect.fn("transcribeWithCodexLogin")(function* (input: {
  readonly helper: CodexAppServerHelper;
  readonly launch: Parameters<CodexAppServerHelper["withClient"]>[0];
  readonly provider: string;
  readonly wav: ArrayBuffer;
}) {
  const { provider } = input;
  const send = Effect.fnUntraced(function* (refreshToken: boolean) {
    const { authMethod, authToken } = yield* input.helper
      .withClient(input.launch, (client) =>
        client.request("getAuthStatus", { includeToken: true, refreshToken }),
      )
      .pipe(
        Effect.mapError(
          (cause) => new ProviderSpeechError({ provider, reason: "unavailable", cause }),
        ),
      );
    const accountId = authMethod === "chatgpt" && authToken ? chatGptAccountId(authToken) : null;
    if (!authToken || !accountId)
      return yield* new ProviderSpeechError({ provider, reason: "signed-out" });
    return yield* sendRecording(
      provider,
      HttpClientRequest.post(CHATGPT_TRANSCRIBE_URL).pipe(
        HttpClientRequest.bearerToken(Redacted.make(authToken)),
        HttpClientRequest.setHeaders({
          "chatgpt-account-id": accountId,
          originator: "codex_cli_rs",
          "user-agent": "t3code",
        }),
        HttpClientRequest.bodyFormData(recordingForm(input.wav)),
      ),
    );
  });
  const first = yield* send(false);
  return yield* readTranscript(provider, first.status === 401 ? yield* send(true) : first);
});
