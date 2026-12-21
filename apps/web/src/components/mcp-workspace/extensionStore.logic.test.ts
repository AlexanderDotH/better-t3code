import { describe, expect, it } from "vite-plus/test";
import { type CatalogMcpConnection, type ExtensionCatalogEntry } from "@t3tools/contracts";
import { catalogMcpServer, catalogServerName, catalogSourceUrl } from "./extensionStore.logic";

it("only opens valid HTTP source pages without embedded credentials", () => {
  expect(catalogSourceUrl("https://github.com/example/tool")).toBe(
    "https://github.com/example/tool",
  );
  expect(catalogSourceUrl("http://example.com")).toBe("http://example.com/");
  for (const url of [
    "javascript:alert(1)",
    "file:///etc/passwd",
    "data:text/html,test",
    "invalid",
    "https://user:secret@example.com",
  ]) {
    expect(catalogSourceUrl(url)).toBeNull();
  }
});

describe("MCP store setup", () => {
  const connection: CatalogMcpConnection = {
    label: "npm",
    transport: "stdio",
    command: "npx",
    url: "",
    headers: {},
    args: [
      { value: "-y" },
      { value: "@example/server@1.0.0" },
      { name: "--root", value: "{directory}" },
      { name: "--optional", value: "{optional}" },
    ],
    env: { TOKEN: "{token}" },
    inputs: [
      {
        key: "directory",
        label: "Directory",
        description: "",
        required: true,
        secret: false,
        defaultValue: "",
      },
      {
        key: "token",
        label: "Token",
        description: "",
        required: true,
        secret: true,
        defaultValue: "",
      },
      {
        key: "optional",
        label: "Optional",
        description: "",
        required: false,
        secret: false,
        defaultValue: "",
      },
    ],
  };
  const entry: ExtensionCatalogEntry = {
    id: "mcp-example",
    kind: "mcp",
    name: "Example",
    source: "example",
    sourceUrl: "https://example.com",
    description: "",
    connections: [connection],
  };
  it("preserves argument boundaries and marks secrets for the environment store", () => {
    const input = {
      connection,
      values: { directory: "/a directory/with spaces", token: "secret" },
    };
    expect(catalogServerName(entry)).toBe("example");
    expect(catalogMcpServer(input).transport).toMatchObject({
      args: ["-y", "@example/server@1.0.0", "--root", "/a directory/with spaces"],
      env: [{ name: "TOKEN", value: "secret", sensitive: true }],
    });
    expect(() => catalogMcpServer({ ...input, values: {} })).toThrow("Directory is required");
    expect(() =>
      catalogMcpServer({ ...input, connection: { ...connection, args: [{ value: "{token}" }] } }),
    ).toThrow("Secrets must");
  });
});
