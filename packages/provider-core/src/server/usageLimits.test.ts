import {
  MAX_USAGE_PACE_SAMPLES,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { makeUsageEstimator } from "./usageEstimate.ts";
import { applyUsageLimitsUpdate, resolveUsageLimitsAfterProbe } from "./usageLimits.ts";

const checkedAt = "2026-09-03T12:00:00.000Z";
const session = {
  id: "five_hour",
  kind: "session",
  label: "Session",
  usedPercent: 40,
  windowDurationMins: 300,
  resetsAt: "2026-09-03T14:00:00.000Z",
} as const;
const weekly = {
  id: "seven_day",
  kind: "weekly",
  label: "Weekly",
  usedPercent: 20,
  windowDurationMins: 10_080,
} as const;
const published = { checkedAt, windows: [session, weekly] };

describe("usage estimates", () => {
  it("learns priority rates separately and defers to the next provider reading", () => {
    const estimator = makeUsageEstimator();
    const snapshot = (usedPercent: number, email = "a@example.com"): ServerProvider => ({
      instanceId: ProviderInstanceId.make("test"),
      driver: ProviderDriverKind.make("claudeAgent"),
      enabled: true,
      installed: true,
      version: null,
      status: "ready",
      auth: { status: "authenticated", email },
      models: [],
      skills: [],
      slashCommands: [],
      checkedAt,
      usageLimits: { checkedAt, windows: [{ ...session, usedPercent }] },
    });
    const record = (provider: ServerProvider, speed: "standard" | "fast", tokens: number) =>
      estimator.record(provider, { speed, model: "test", tokens }, Date.parse(checkedAt));
    estimator.observe(snapshot(0));
    for (let point = 1; point <= 15; point += 1) {
      const fast = point % 2 === 0;
      record(snapshot(point - 1), fast ? "fast" : "standard", fast ? 500 : 1000);
      estimator.observe(snapshot(point));
    }
    const original = snapshot(15);
    const first = record(original, "standard", 200);
    expect(first?.windows[0]).toMatchObject({ usedPercent: 15, estimatedUsedPercent: 15.2 });
    const second = record(original, "fast", 200);
    expect(second?.windows[0]?.estimatedUsedPercent).toBe(15.6);
    expect(
      resolveUsageLimitsAfterProbe({ published: second, probed: snapshot(16).usageLimits })
        ?.windows[0]?.estimatedUsedPercent,
    ).toBeUndefined();
    estimator.observe(snapshot(16.2));
    expect(record(snapshot(16.2), "fast", 200)?.windows[0]?.estimatedUsedPercent).toBeUndefined();
    const switched = snapshot(10, "b@example.com");
    estimator.observe(switched);
    expect(record(switched, "standard", 500)?.windows[0]?.estimatedUsedPercent).toBeUndefined();
  });
});

describe("applyUsageLimitsUpdate", () => {
  it("returns the published object itself when no window moved", () => {
    const next = applyUsageLimitsUpdate({
      previous: published,
      checkedAt: "2026-09-03T12:00:05.000Z",
      update: {
        windows: [
          { ...weekly },
          { id: "five_hour", kind: "session", label: "Session", usedPercent: 40 },
        ],
      },
    });
    expect(next).toBe(published);
    const scoped = { checkedAt, windows: [{ ...weekly, modelIds: ["opencode/a"] }] };
    const providerScoped = { checkedAt, windows: [{ ...weekly, providerIds: ["opencode"] }] };
    expect(
      applyUsageLimitsUpdate({
        previous: providerScoped,
        checkedAt,
        update: { windows: [{ ...weekly, providerIds: ["console-custom"] }] },
      })?.windows[0]?.providerIds,
    ).toEqual(["console-custom"]);
    expect(
      applyUsageLimitsUpdate({
        previous: scoped,
        checkedAt,
        update: { windows: [{ ...weekly, modelIds: ["opencode/a"] }] },
      }),
    ).toBe(scoped);
    expect(
      applyUsageLimitsUpdate({
        previous: scoped,
        checkedAt,
        update: { windows: [{ ...weekly, modelIds: ["opencode/b"] }] },
      })?.windows[0]?.modelIds,
    ).toEqual(["opencode/b"]);
  });

  it("upserts by id and keeps the reset a percent-only update omits", () => {
    const next = applyUsageLimitsUpdate({
      previous: published,
      checkedAt: "2026-09-03T12:00:05.000Z",
      update: {
        windows: [{ id: "five_hour", kind: "session", label: "Session", usedPercent: 55 }],
      },
    });
    expect(next).not.toBe(published);
    expect(next).toEqual({
      checkedAt: "2026-09-03T12:00:05.000Z",
      windows: [{ ...session, usedPercent: 55 }, weekly],
    });
  });
});

describe("resolveUsageLimitsAfterProbe", () => {
  it.each(["weekly", "monthly", "other"] as const)(
    "retains the baseline of an observed %s quota when a fresh provider has partial history",
    (kind) => {
      const window = { ...weekly, kind, resetsAt: "2026-09-09T12:00:00.000Z" };
      const baseline = { at: "2026-09-02T23:00:00.000Z", usedPercent: 18 };
      const current = { at: checkedAt, usedPercent: 20 };
      const published = {
        checkedAt: baseline.at,
        windows: [{ ...window, usedPercent: 18, usageHistory: [baseline] }],
      };
      const probed = { checkedAt, windows: [{ ...window, usageHistory: [current] }] };
      const resolved = resolveUsageLimitsAfterProbe({ published, probed });
      expect(resolved?.windows[0]).toMatchObject({
        usageHistorySource: "observed",
        usageHistory: [baseline, current],
      });
      const changedDuration = resolveUsageLimitsAfterProbe({
        published: resolved,
        probed: { checkedAt, windows: [{ ...window, windowDurationMins: 30 * 24 * 60 }] },
      });
      expect(changedDuration?.windows[0]?.usageHistory).toEqual([current]);
      const reset = resolveUsageLimitsAfterProbe({
        published: resolved,
        probed: { checkedAt, windows: [{ ...resolved!.windows[0]!, usedPercent: 0 }] },
      });
      expect(reset?.windows[0]?.usageHistory).toEqual([{ at: checkedAt, usedPercent: 0 }]);
    },
  );

  it("does not collect daily history for quotas without a reliable multi-day clock", () => {
    for (const window of [
      weekly,
      { ...weekly, resetsAt: "2026-09-10T12:00:00.000Z", windowDurationMins: undefined },
      session,
    ]) {
      expect(
        resolveUsageLimitsAfterProbe({
          published: undefined,
          probed: { checkedAt, windows: [window] },
        })?.windows[0]?.usageHistory,
      ).toBeUndefined();
    }
  });

  it("retains observed weekly usage through probes and updates, resetting with the quota", () => {
    const initial = { ...weekly, resetsAt: "2026-09-10T12:00:00.000Z" };
    const first = resolveUsageLimitsAfterProbe({
      published: undefined,
      probed: { checkedAt, windows: [initial] },
    })!;
    const changedAt = "2026-09-03T13:00:00.000Z";
    const changed = applyUsageLimitsUpdate({
      previous: first,
      checkedAt: changedAt,
      update: { windows: [{ ...initial, usedPercent: 22 }] },
    })!;
    expect(changed.windows[0]?.usageHistory).toEqual([
      { at: checkedAt, usedPercent: 20 },
      { at: changedAt, usedPercent: 22 },
    ]);
    const probed = resolveUsageLimitsAfterProbe({
      published: changed,
      probed: { checkedAt: "2026-09-03T14:00:00.000Z", windows: [{ ...initial, usedPercent: 22 }] },
    })!;
    expect(probed.windows[0]?.usageHistory).toEqual(changed.windows[0]?.usageHistory);
    // The reset time a provider reports wanders within a second from one response to the next.
    const drifted = resolveUsageLimitsAfterProbe({
      published: probed,
      probed: {
        checkedAt: "2026-09-03T14:30:00.000Z",
        windows: [{ ...initial, usedPercent: 23, resetsAt: "2026-09-10T12:00:00.147Z" }],
      },
    })!;
    expect(drifted.windows[0]?.usageHistory).toEqual([
      ...changed.windows[0]!.usageHistory!,
      { at: "2026-09-03T14:30:00.000Z", usedPercent: 23 },
    ]);
    const resetAt = "2026-09-03T15:00:00.000Z";
    const reset = applyUsageLimitsUpdate({
      previous: probed,
      checkedAt: resetAt,
      update: { windows: [{ ...initial, usedPercent: 0 }] },
    })!;
    expect(reset.windows[0]?.usageHistory).toEqual([{ at: resetAt, usedPercent: 0 }]);

    let bounded = first;
    for (let index = 1; index <= 2 * MAX_USAGE_PACE_SAMPLES + 2; index += 1) {
      bounded = applyUsageLimitsUpdate({
        previous: bounded,
        checkedAt: DateTime.formatIso(DateTime.makeUnsafe(Date.parse(checkedAt) + index * 60_000)),
        update: { windows: [{ ...initial, usedPercent: 20 + index / 100 }] },
      })!;
    }
    expect(bounded.windows[0]!.usageHistory!.length).toBeLessThanOrEqual(MAX_USAGE_PACE_SAMPLES);
    expect(bounded.windows[0]?.usageHistory?.[0]).toEqual({ at: checkedAt, usedPercent: 20 });
    expect(bounded.windows[0]?.usageHistory?.at(-1)?.usedPercent).toBeCloseTo(30.26);
    expect(
      bounded.windows[0]?.usageHistory?.findLast(
        (sample) => Date.parse(sample.at) < Date.parse("2026-09-04T00:00:00.000Z"),
      ),
    ).toEqual({
      at: "2026-09-03T23:59:00.000Z",
      usedPercent: 27.19,
    });
  });

  it("keeps Codex transcript history for the same quota epoch only", () => {
    const native = {
      ...weekly,
      resetsAt: "2026-09-10T12:00:00.000Z",
      usageHistorySource: "codex" as const,
      usageHistory: [{ at: "2026-09-03T08:04:00.000Z", usedPercent: 20, hasUsage: true }],
    };
    const previous = { checkedAt, windows: [native] };
    const live = { ...native, usedPercent: 21, usageHistory: undefined };
    expect(
      applyUsageLimitsUpdate({ previous, checkedAt, update: { windows: [live] } })?.windows[0]
        ?.usageHistory,
    ).toEqual(native.usageHistory);
    expect(
      resolveUsageLimitsAfterProbe({ published: previous, probed: { checkedAt, windows: [live] } })
        ?.windows[0]?.usageHistory,
    ).toEqual(native.usageHistory);
    expect(
      applyUsageLimitsUpdate({
        previous,
        checkedAt,
        update: { windows: [{ ...live, resetsAt: "2026-09-10T12:00:01.000Z" }] },
      })?.windows[0]?.usageHistory,
    ).toEqual(native.usageHistory);
    for (const window of [
      { ...live, usedPercent: 0 },
      { ...live, resetsAt: "2026-09-17T12:00:00.000Z" },
    ]) {
      expect(
        resolveUsageLimitsAfterProbe({
          published: previous,
          probed: { checkedAt, windows: [window] },
        })?.windows[0]?.usageHistory,
      ).toEqual([]);
    }
  });

  it("uses read order for windows while taking metadata from the successful probe", () => {
    const live = {
      checkedAt: "2026-09-03T12:00:05.000Z",
      windows: [
        { ...session, usedPercent: 95 },
        { ...weekly, usedPercent: 70 },
      ],
      resetCredits: { availableCount: 2 },
      externalUsage: { label: "Old dashboard", url: "https://example.com/old" },
    };
    const probed = {
      ...published,
      windows: [{ ...session, usedPercent: 0 }],
      resetCredits: { availableCount: 1 },
      externalUsage: { label: "Usage dashboard", url: "https://example.com/usage" },
    };

    expect(resolveUsageLimitsAfterProbe({ published: live, probed })).toEqual({
      ...probed,
      checkedAt: live.checkedAt,
      windows: live.windows,
    });

    const sameTime = { ...probed, checkedAt: live.checkedAt };
    const newer = { ...probed, checkedAt: "2026-09-03T12:00:06.000Z" };
    expect(resolveUsageLimitsAfterProbe({ published: live, probed: sameTime })).toEqual(sameTime);
    expect(resolveUsageLimitsAfterProbe({ published: live, probed: newer })).toEqual(newer);
  });

  it("keeps the last good windows through a failed probe but not an unsupported one", () => {
    const failed = { checkedAt, windows: [], unavailable: { reason: "probeFailed" as const } };
    const unsupported = { checkedAt, windows: [], unavailable: { reason: "unsupported" as const } };
    expect(resolveUsageLimitsAfterProbe({ published, probed: failed })).toBe(published);
    expect(resolveUsageLimitsAfterProbe({ published, probed: unsupported })).toBe(unsupported);
    expect(resolveUsageLimitsAfterProbe({ published: undefined, probed: failed })).toBe(failed);
    const window = { ...weekly, resetsAt: "2026-09-10T12:00:00.000Z" };
    const switched = resolveUsageLimitsAfterProbe({
      published: {
        checkedAt,
        credentialFingerprint: "account-a",
        windows: [
          {
            ...window,
            usageHistory: [{ at: checkedAt, usedPercent: 20 }],
          },
        ],
      },
      probed: {
        checkedAt: "2026-09-03T13:00:00.000Z",
        credentialFingerprint: "account-b",
        windows: [{ ...window, usedPercent: 22 }],
      },
    });
    expect(switched?.windows[0]?.usageHistory).toEqual([
      { at: "2026-09-03T13:00:00.000Z", usedPercent: 22 },
    ]);
  });
});
