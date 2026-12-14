import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { ThreadId } from "./baseSchemas.ts";
import { GuestRedeemRequest, GuestShareCreateInput } from "./guestShare.ts";

const encode = Schema.encodeSync(GuestShareCreateInput);
const decode = Schema.decodeUnknownSync(GuestShareCreateInput);
const decodeLegacy = Schema.decodeUnknownSync(Schema.Struct({ threadId: ThreadId }));

it("supports legacy guest links without letting older hosts issue read-only links as writable", () => {
  const threadId = ThreadId.make("compatibility");
  expect(() => decodeLegacy(encode({ readOnlyThreadId: threadId }))).toThrow();
  expect(decode({ threadId })).toEqual({ threadId });
  expect(decodeLegacy(encode({ threadId }))).toEqual({ threadId });
});

const isRedeem = Schema.is(GuestRedeemRequest);

describe("GuestRedeemRequest", () => {
  it("accepts a one-line name and rejects names that break the attribution line", () => {
    expect(isRedeem({ credential: "invite", name: "Maya Chen" })).toBe(true);
    for (const name of [
      "Maya\nowner",
      "Maya owner",
      "Maya owner",
      "Maya\u0007",
      "Theo\u202E (owner)",
      "Theo\u2066x",
    ]) {
      expect(isRedeem({ credential: "invite", name })).toBe(false);
    }
  });
});
