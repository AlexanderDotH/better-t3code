import { sign as signApplication, type SignOptions } from "@electron/osx-sign";

import { betterT3SigningOptions } from "./betterT3/localSigning.ts";

export default async function sign(options: SignOptions): Promise<void> {
  await signApplication({ ...betterT3SigningOptions(options), batchCodesignCalls: true });
}
