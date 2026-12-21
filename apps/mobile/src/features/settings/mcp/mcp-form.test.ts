import { type McpServerConfig, ProviderInstanceId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { mcpDraftFromServer, mcpServerFromDraft } from "./mcp-form";

describe("mobile MCP forms", () => {
  const secret = { value: "", sensitive: true, valueRedacted: true };
  const servers: readonly McpServerConfig[] = [
    {
      enabled: false,
      transport: {
        type: "stdio",
        command: "docs",
        args: ["-y", "two words", ""],
        env: [{ name: "TOKEN", ...secret }],
      },
    },
    {
      enabled: true,
      transport: {
        type: "http",
        url: "https://example.com/mcp",
        headers: [{ name: "Authorization", ...secret }],
        oauth: { clientId: "docs", clientSecret: secret, issuer: "https://example.com" },
      },
    },
  ];

  it("preserves exact arguments, provider IDs, OAuth registration and stored secrets on edit", () => {
    const target = [ProviderInstanceId.make("codex")];
    for (const server of servers) {
      const draft = mcpDraftFromServer("docs", server, target);
      expect(draft.target).toEqual(target);
      expect(mcpServerFromDraft(draft, ["docs"], "docs")).toEqual(server);
    }
  });

  it("keeps the original source for a renamed secret and drops it when the value changes", () => {
    const draft = mcpDraftFromServer("docs", servers[0]);
    const entry = { ...draft.env[0]!, name: "NEW_TOKEN" };
    expect(mcpServerFromDraft({ ...draft, env: [entry] }, []).transport).toMatchObject({
      env: [{ name: "NEW_TOKEN", ...secret, storedAs: { server: "docs", variable: "TOKEN" } }],
    });
    expect(() =>
      mcpServerFromDraft({ ...draft, env: [{ ...entry, sensitive: false }] }, []),
    ).toThrow("secretReenter");
    expect(
      mcpServerFromDraft(
        { ...draft, env: [{ ...entry, value: "replacement", valueRedacted: false }] },
        [],
      ).transport,
    ).toMatchObject({
      env: [{ name: "NEW_TOKEN", sensitive: true, value: "replacement" }],
    });
  });

  it("rejects reserved names, duplicates, empty targets and invalid transports", () => {
    const draft = { ...mcpDraftFromServer("docs"), command: "docs" };
    const cases = [
      { patch: { name: "t3-code" }, error: "invalidConfig" },
      { patch: { name: "Uppercase" }, error: "invalidConfig" },
      { patch: { name: " " }, error: "nameRequired" },
      { patch: { command: " " }, error: "commandRequired" },
      { patch: { target: [] }, error: "providerRequired" },
      { patch: { transport: "http" as const, url: "file:///private" }, error: "urlInvalid" },
    ];
    for (const { patch, error } of cases) {
      expect(() => mcpServerFromDraft({ ...draft, ...patch }, [])).toThrow(`mobile.mcp.${error}`);
    }
    expect(() => mcpServerFromDraft(draft, ["docs"])).toThrow("identifierDuplicate");
    const entry = {
      rowId: "1",
      name: "Authorization",
      value: "",
      sensitive: false,
      valueRedacted: false,
    };
    expect(() =>
      mcpServerFromDraft(
        {
          ...draft,
          transport: "http",
          url: "https://example.com",
          headers: [entry, { ...entry, rowId: "2", name: "authorization" }],
        },
        [],
      ),
    ).toThrow("secretNameDuplicate");
  });
});
