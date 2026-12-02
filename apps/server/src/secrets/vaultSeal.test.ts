import { assert, describe, it } from "@effect/vitest";

import { makeSealer } from "./vaultSeal.ts";

describe("vaultSeal", () => {
  it("stores no plaintext bytes and opens to the original value", () => {
    const sealer = makeSealer();
    const plaintext = "correct-horse-battery-staple-ünïcode";
    const sealed = sealer.seal(plaintext);
    const plainBytes = Buffer.from(plaintext, "utf8");

    for (const part of [sealed.iv, sealed.tag, sealed.ciphertext]) {
      assert.strictEqual(part.indexOf(plainBytes), -1);
    }
    assert.strictEqual(sealed.ciphertext.length, plainBytes.length);
    assert.strictEqual(sealed.iv.length, 12);
    assert.strictEqual(sealer.open(sealed), plaintext);
    assert.notDeepEqual(sealer.seal(plaintext).iv, sealed.iv);
  });

  it("refuses tampered ciphertext and another process's key", () => {
    const sealer = makeSealer();
    const sealed = sealer.seal("hunter2");
    const tampered = Buffer.from(sealed.ciphertext);
    tampered[0] = tampered[0]! ^ 0xff;

    assert.throws(() => sealer.open({ ...sealed, ciphertext: tampered }));
    assert.throws(() => makeSealer().open(sealed));
  });
});
