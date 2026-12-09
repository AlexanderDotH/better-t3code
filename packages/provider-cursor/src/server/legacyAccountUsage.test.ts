import { assert, describe, it } from "@effect/vitest";

import { CursorKeychainTimeoutError } from "./macKeychainPassword.ts";
import { readLegacyCursorAccountUsage } from "./legacyAccountUsage.ts";

describe("readLegacyCursorAccountUsage", () => {
  it("leaves account usage unavailable when the login would require approval", async () => {
    let requests = 0;
    const result = await readLegacyCursorAccountUsage(
      0,
      1,
      async () => {
        requests++;
        throw new Error("No network expected without a login");
      },
      async () => null,
    );
    assert.isTrue(result.missing);
    assert.isNull(result.accountKey);
    assert.isEmpty(result.records);
    assert.include(result.error ?? "", "accessible without a macOS password dialog");
    assert.strictEqual(requests, 0);
  });

  it("reports a failed background read without requesting Keychain approval", async () => {
    const result = await readLegacyCursorAccountUsage(
      0,
      1,
      () => Promise.reject(new Error("no network expected")),
      () => Promise.reject(new CursorKeychainTimeoutError()),
    );
    assert.deepStrictEqual(result, {
      accountKey: null,
      records: [],
      missing: false,
      error: "Cursor credentials could not be read without a macOS password dialog.",
    });
  });

  it("uses only the established dashboard endpoint and never follows a redirect", async () => {
    const fixture = `header.${Buffer.from(JSON.stringify({ sub: "fixture-user" })).toString("base64url")}.signature`;
    const result = await readLegacyCursorAccountUsage(
      0,
      10,
      async (url, init) => {
        assert.strictEqual(url, "https://cursor.com/api/dashboard/get-filtered-usage-events");
        assert.strictEqual(init.redirect, "error");
        assert.strictEqual(init.method, "POST");
        assert.isTrue(init.signal instanceof AbortSignal);
        return Response.json({
          totalUsageEventsCount: 1,
          usageEventsDisplay: [
            {
              timestamp: 1,
              model: "claude-sonnet-4-5",
              tokenUsage: { inputTokens: 3, outputTokens: 2 },
            },
          ],
        });
      },
      async () => fixture,
    );
    assert.isNull(result.error);
    assert.lengthOf(result.records, 1);
    assert.strictEqual(result.records[0]?.totals.outputTokens, 2);
    assert.notInclude(result.accountKey!, "fixture-user");
  });
});
