import type { ServerProviderUsageLimits, ServerProviderUsageWindow } from "@t3tools/contracts";
import {
  clampPercent,
  makeUnavailableUsageLimits,
  makeUsageLimits,
} from "@t3tools/provider-core/server/usageLimits";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { FetchHttpClient, HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

// Fireworks documents none of this. These are the calls its own Nexus CLI makes for its status
// line (github.com/fw-ai-external/nexus-cli, lib/fireworks/credit-standing.mjs).
const FIREWORKS_ACCOUNT_API = "https://api.fireworks.ai";
const RESOURCE_ID = /^[^/\s]+$/;
const USER_RESOURCE = /^accounts\/([^/\s]+)\/users\/([^/\s]+)$/;

const PlanWindow = Schema.Struct({
  usedPercent: Schema.Number,
  startTime: Schema.optional(Schema.String),
  endTime: Schema.optional(Schema.String),
});
const PlanUsage = Schema.Struct({
  rollingWindow: Schema.optional(Schema.NullOr(PlanWindow)),
  monthly: Schema.optional(Schema.NullOr(PlanWindow)),
});
const Users = Schema.Struct({
  users: Schema.optional(Schema.Array(Schema.Struct({ name: Schema.optional(Schema.String) }))),
});

function planWindow(
  window: typeof PlanWindow.Type | null | undefined,
  shape: Pick<ServerProviderUsageWindow, "id" | "kind" | "label">,
): ReadonlyArray<ServerProviderUsageWindow> {
  if (!window || !Number.isFinite(window.usedPercent)) return [];
  const start = Date.parse(window.startTime ?? "");
  const end = Date.parse(window.endTime ?? "");
  return [
    {
      ...shape,
      usedPercent: clampPercent(window.usedPercent),
      ...(Number.isFinite(end) ? { resetsAt: DateTime.formatIso(DateTime.makeUnsafe(end)) } : {}),
      ...(Number.isFinite(start) && end > start
        ? { windowDurationMins: Math.round((end - start) / 60_000) }
        : {}),
    },
  ];
}

/** A Nexus plan meters a rolling window and a billing period; other accounts report neither. */
function fireworksPlanUsageToLimits(
  usage: typeof PlanUsage.Type,
  checkedAt: string,
): ServerProviderUsageLimits {
  const windows = [
    ...planWindow(usage.rollingWindow, { id: "rolling", kind: "session", label: "Session" }),
    ...planWindow(usage.monthly, { id: "monthly", kind: "monthly", label: "Monthly" }),
  ];
  return windows.length > 0
    ? makeUsageLimits({ checkedAt, windows })
    : makeUnavailableUsageLimits({ checkedAt, reason: "unsupported" });
}

/** A request the account will keep refusing, as opposed to one worth another try. */
const isRefusal = (status: number) =>
  status >= 400 && status < 500 && status !== 408 && status !== 429;

class FireworksUsageUnsupported extends Schema.TaggedError<FireworksUsageUnsupported>()(
  "FireworksUsageUnsupported",
  {},
) {}
const isUnsupported = Schema.is(FireworksUsageUnsupported);

/**
 * Reads the plan usage of the account an API key belongs to. The key names no user, so the first
 * read finds the user through the key's account and developer email and later reads reuse it.
 */
export const makeFireworksUsageLimitsReader = Effect.fn("makeFireworksUsageLimitsReader")(
  function* <E>(input: {
    readonly resolveApiKey: Effect.Effect<Option.Option<Redacted.Redacted<string>>, E>;
  }) {
    const client = yield* HttpClient.HttpClient;
    let known: { readonly apiKey: string; readonly user: string } | undefined;

    const get = (url: string, apiKey: string) =>
      client
        .execute(
          HttpClientRequest.get(url).pipe(
            HttpClientRequest.bearerToken(apiKey),
            HttpClientRequest.setHeader("accept", "application/json"),
          ),
        )
        .pipe(
          Effect.provideService(FetchHttpClient.RequestInit, {
            redirect: "manual",
            credentials: "omit",
          }),
        );
    const refusedMeansUnsupported = (response: HttpClientResponse.HttpClientResponse) =>
      isRefusal(response.status)
        ? Effect.fail(new FireworksUsageUnsupported())
        : HttpClientResponse.filterStatusOk(response);

    const findUser = Effect.fn("FireworksUsageLimits.findUser")(function* (apiKey: string) {
      const identity = yield* HttpClientResponse.filterStatusOk(
        yield* get(`${FIREWORKS_ACCOUNT_API}/verifyApiKey`, apiKey),
      );
      const account = (identity.headers["x-fireworks-account-id"] ?? "")
        .trim()
        .replace(/^accounts\//, "");
      const email = (identity.headers["x-fireworks-developer-email"] ?? "").trim();
      // A service account key carries no developer email, so it has no seat to meter.
      if (!RESOURCE_ID.test(account) || !email || email.includes('"')) {
        return yield* new FireworksUsageUnsupported();
      }
      const query = new URLSearchParams({ filter: `email="${email}"`, pageSize: "2" });
      const { users = [] } = yield* HttpClientResponse.schemaBodyJson(Users)(
        yield* refusedMeansUnsupported(
          yield* get(
            `${FIREWORKS_ACCOUNT_API}/v1/accounts/${encodeURIComponent(account)}/users?${query}`,
            apiKey,
          ),
        ),
      );
      const names = users.flatMap(({ name }) => (name && USER_RESOURCE.test(name) ? [name] : []));
      if (names.length !== 1) return yield* new FireworksUsageUnsupported();
      return names[0]!;
    });

    return Effect.gen(function* () {
      const checkedAt = DateTime.formatIso(yield* DateTime.now);
      return yield* Effect.gen(function* () {
        const key = Option.getOrUndefined(yield* input.resolveApiKey);
        if (key === undefined) return yield* new FireworksUsageUnsupported();
        const apiKey = Redacted.value(key);
        const user = known?.apiKey === apiKey ? known.user : yield* findUser(apiKey);
        known = { apiKey, user };
        const [, account, seat] = USER_RESOURCE.exec(user)!;
        const response = yield* get(
          `${FIREWORKS_ACCOUNT_API}/v1/accounts/${encodeURIComponent(account!)}/users/${encodeURIComponent(seat!)}/nexusPlanUsage`,
          apiKey,
        );
        const usage = yield* HttpClientResponse.schemaBodyJson(PlanUsage)(
          yield* refusedMeansUnsupported(response),
        );
        return fireworksPlanUsageToLimits(usage, checkedAt);
      }).pipe(
        Effect.timeout("10 seconds"),
        Effect.catch((error) =>
          Effect.succeed(
            isUnsupported(error)
              ? makeUnavailableUsageLimits({ checkedAt, reason: "unsupported" })
              : makeUnavailableUsageLimits({
                  checkedAt,
                  reason: "probeFailed",
                  message: "Fireworks could not read plan usage.",
                }),
          ),
        ),
      );
    });
  },
);
