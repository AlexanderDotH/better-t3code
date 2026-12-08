// @effect-diagnostics-next-line nodeBuiltinImport:off -- Effect's Crypto has no AES-GCM cipher.
import * as NodeCrypto from "node:crypto";

export interface SealedValue {
  readonly iv: Buffer;
  readonly tag: Buffer;
  readonly ciphertext: Buffer;
}

/**
 * AES-256-GCM under a random key that lives only in this closure: never persisted, never logged.
 * `open` throws when the sealed bytes were changed.
 */
export const makeSealer = () => {
  const key = NodeCrypto.randomBytes(32);
  return {
    seal: (plaintext: string): SealedValue => {
      const iv = NodeCrypto.randomBytes(12);
      const cipher = NodeCrypto.createCipheriv("aes-256-gcm", key, iv);
      const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
      return { iv, tag: cipher.getAuthTag(), ciphertext };
    },
    open: (sealed: SealedValue): string => {
      const decipher = NodeCrypto.createDecipheriv("aes-256-gcm", key, sealed.iv);
      decipher.setAuthTag(sealed.tag);
      const plain = Buffer.concat([decipher.update(sealed.ciphertext), decipher.final()]);
      const value = plain.toString("utf8");
      plain.fill(0);
      return value;
    },
  };
};
