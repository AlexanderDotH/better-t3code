import { expect, it, vi } from "vite-plus/test";

import { runServer } from "../server.ts";

const composed = vi.hoisted((): Array<string> => []);

vi.mock("../telemetry/AnalyticsService.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../telemetry/AnalyticsService.ts")>();
  return {
    ...actual,
    get layer() {
      composed.push("sending");
      return actual.layer;
    },
  };
});

vi.mock("./analyticsDisabled.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./analyticsDisabled.ts")>();
  return {
    get layer() {
      composed.push("disabled");
      return actual.layer;
    },
  };
});

// The privacy docs promise that no usage event leaves the server. A merge can bring the sender
// back without a conflict or a type error, because both layers provide the same service.
it("composes the server with analytics that cannot send", () => {
  expect(runServer).toBeDefined();
  expect(composed).toEqual(["disabled"]);
});
