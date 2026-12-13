import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { SecretRequestAnswerInput, secretRequestPageUrl } from "./secretRequest.ts";

describe("secretRequestPageUrl", () => {
  it("opens only http and https pages", () => {
    expect(secretRequestPageUrl("https://accounts.google.com/o/oauth2/auth?x=1")?.host).toBe(
      "accounts.google.com",
    );
    expect(secretRequestPageUrl("javascript:alert(1)")).toBeNull();
    expect(secretRequestPageUrl("https://?state=x")).toBeNull();
    expect(secretRequestPageUrl("not a url")).toBeNull();
  });
});

describe("SecretRequestAnswerInput", () => {
  it.each([
    { type: "approve" },
    { type: "save", secret: "test-value" },
    { type: "save", values: { account: "test-value" } },
    { type: "reference", reference: { provider: "test-vault", reference: "op://test/item/field" } },
  ])("retains the $type answer across the RPC wire", (answer) => {
    const codec = Schema.toCodecJson(SecretRequestAnswerInput);
    const input = { threadId: "thread-1", turnItemId: "item-1", answer };
    expect(Schema.encodeSync(codec)(Schema.decodeSync(codec)(input))).toEqual(input);
  });
});
