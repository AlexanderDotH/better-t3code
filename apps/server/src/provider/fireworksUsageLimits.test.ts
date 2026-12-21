import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import { makeFireworksUsageLimitsReader } from "./fireworksUsageLimits.ts";

const USER = "accounts/acme-1/users/dev-7";

function reader(respond: (path: string) => Response) {
  const paths: Array<string> = [];
  return makeFireworksUsageLimitsReader({
    resolveApiKey: Effect.succeedSome(Redacted.make("fw_key")),
  }).pipe(
    Effect.provideService(
      HttpClient.HttpClient,
      HttpClient.make((request) => {
        expect(request.headers.authorization).toBe("Bearer fw_key");
        const url = new URL(request.url);
        paths.push(`${url.pathname}${url.search}`);
        expect(url.origin).toBe("https://api.fireworks.ai");
        return Effect.succeed(HttpClientResponse.fromWeb(request, respond(url.pathname)));
      }),
    ),
    Effect.map((read) => ({ read, paths })),
  );
}

const identity = () =>
  new Response(null, {
    headers: {
      "x-fireworks-account-id": "acme-1",
      "x-fireworks-developer-email": "dev@example.com",
    },
  });

describe("Fireworks plan usage", () => {
  it.effect("finds the key's seat once and reads both plan windows", () =>
    Effect.gen(function* () {
      const { read, paths } = yield* reader((path) =>
        path === "/verifyApiKey"
          ? identity()
          : path.endsWith("/users")
            ? Response.json({ users: [{ name: USER }] })
            : Response.json({
                name: `${USER}/nexusPlanUsage`,
                overageStatus: "OVERAGE_STATUS_DISABLED",
                rollingWindow: {
                  startTime: "2026-12-18T11:31:27Z",
                  endTime: "2026-12-18T16:31:27Z",
                  usedPercent: 1.038526125,
                },
                monthly: {
                  startTime: "2026-12-15T00:00:00Z",
                  endTime: "2026-12-23T00:00:00Z",
                  usedPercent: 125.7,
                },
              }),
      );

      const limits = yield* read;
      expect(limits.unavailable).toBeUndefined();
      expect(limits.windows).toEqual([
        {
          id: "rolling",
          kind: "session",
          label: "Session",
          usedPercent: 1.038526125,
          resetsAt: "2026-12-18T16:31:27.000Z",
          windowDurationMins: 300,
        },
        {
          id: "monthly",
          kind: "monthly",
          label: "Monthly",
          usedPercent: 100,
          resetsAt: "2026-12-23T00:00:00.000Z",
          windowDurationMins: 8 * 24 * 60,
        },
      ]);
      expect(paths).toEqual([
        "/verifyApiKey",
        "/v1/accounts/acme-1/users?filter=email%3D%22dev%40example.com%22&pageSize=2",
        "/v1/accounts/acme-1/users/dev-7/nexusPlanUsage",
      ]);

      yield* read;
      expect(paths.slice(3)).toEqual(["/v1/accounts/acme-1/users/dev-7/nexusPlanUsage"]);
    }),
  );

  it.effect("shows no limits for an account without a plan and keeps a failed read apart", () =>
    Effect.gen(function* () {
      const noPlan = yield* reader((path) =>
        path === "/verifyApiKey"
          ? identity()
          : path.endsWith("/users")
            ? Response.json({ users: [{ name: USER }] })
            : Response.json({ code: 5, message: "not found" }, { status: 404 }),
      );
      expect((yield* noPlan.read).unavailable).toEqual({ reason: "unsupported" });

      // A service account key has no developer email, so no seat is metered.
      const serviceKey = yield* reader(
        () => new Response(null, { headers: { "x-fireworks-account-id": "acme-1" } }),
      );
      expect((yield* serviceKey.read).unavailable).toEqual({ reason: "unsupported" });
      expect(serviceKey.paths).toEqual(["/verifyApiKey"]);

      const down = yield* reader(() => new Response(null, { status: 503 }));
      expect((yield* down.read).unavailable?.reason).toBe("probeFailed");

      const keyless = yield* makeFireworksUsageLimitsReader({
        resolveApiKey: Effect.succeedNone,
      }).pipe(
        Effect.provideService(
          HttpClient.HttpClient,
          HttpClient.make(() => Effect.die("must not call Fireworks without a key")),
        ),
      );
      expect((yield* keyless).unavailable).toEqual({ reason: "unsupported" });
    }),
  );
});
