import { describe, expect, it } from "vite-plus/test";

import {
  isEligibleSourceFile,
  isIgnoredSourceDirectory,
  isSecretSourcePath,
} from "./SourcePathPolicy.ts";

describe("source path policy", () => {
  it("rejects generated dependency and VCS directories", () => {
    for (const name of [".git", ".cache", "node_modules", "dist", "build", "target"]) {
      expect(isIgnoredSourceDirectory(name)).toBe(true);
    }
    expect(isIgnoredSourceDirectory("src")).toBe(false);
    expect(isIgnoredSourceDirectory("docs")).toBe(false);
  });

  it("rejects credentials and secret-bearing paths before reading their contents", () => {
    for (const path of [
      ".env",
      ".env.production",
      "config/secrets.json",
      "config/credentials-prod.json",
      "config/credentials-prod/aws.json",
      "config/oauth.json",
      "config/service-account.production.json",
      "config/service-account.production.properties",
      "config/firebase-adminsdk-production.json",
      "credentials/aws.json",
      "certs/private.pem",
      "keys/id_ecdsa",
      "keys/id_rsa",
      "kubeconfig",
      "terraform.tfstate",
      ".netrc",
      ".npmrc",
    ]) {
      expect(isSecretSourcePath(path)).toBe(true);
    }
    expect(isSecretSourcePath("src/secretary.ts")).toBe(false);
    expect(isSecretSourcePath("docs/authentication.md")).toBe(false);
  });

  it("accepts source, manifests, and documentation while rejecting binaries and maps", () => {
    for (const path of ["src/index.ts", "README.md", "package.json", "Cargo.toml", "go.mod"]) {
      expect(isEligibleSourceFile(path)).toBe(true);
    }
    for (const path of [
      "logo.png",
      "bundle.js.map",
      "archive.zip",
      "generated.min.js",
      "node_modules/react/index.ts",
      "dist/index.ts",
    ]) {
      expect(isEligibleSourceFile(path)).toBe(false);
    }
  });
});
