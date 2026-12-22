import { AgentAppId } from "@t3tools/contracts";
import { parseAgentAppBlock, resolveAgentAppSaveTarget } from "@t3tools/shared/agentUi";
import { describe, expect, it } from "vite-plus/test";

import {
  agentAppApprovalChanges,
  agentAppBlockText,
  readExportedAgentApp,
} from "./agentApps.logic";

describe("resolveAgentAppSaveTarget", () => {
  const first = { id: AgentAppId.make("a"), name: "Weather", sourceThreadId: "thread-1" };
  const duplicate = { id: AgentAppId.make("b"), name: "Weather", sourceThreadId: "thread-2" };

  it("uses the saved edit target after the app is renamed, even when another app has the new name", () => {
    expect(
      resolveAgentAppSaveTarget([first, duplicate], { name: duplicate.name }, "edit", first.id),
    ).toEqual({ app: first, status: "update" });
    expect(
      resolveAgentAppSaveTarget([duplicate], { name: duplicate.name }, "edit", first.id),
    ).toEqual({ app: null, status: "missing" });
  });

  it("prefers an app from the same chat and offers an update for a unique name from another chat", () => {
    expect(
      resolveAgentAppSaveTarget([first, duplicate], { name: " weather " }, "thread-2", null).app,
    ).toBe(duplicate);
    expect(
      resolveAgentAppSaveTarget([first], { name: " weather " }, "old-edit-thread", null).app,
    ).toBe(first);
  });

  it("blocks saving over an ambiguous name without blocking a new name", () => {
    expect(
      resolveAgentAppSaveTarget([first, duplicate], { name: "Weather" }, "other", null),
    ).toEqual({ app: null, status: "ambiguous" });
    expect(
      resolveAgentAppSaveTarget([first, duplicate], { name: "Traffic" }, "other", null),
    ).toEqual({ app: null, status: "new" });
  });
});

describe("agentAppApprovalChanges", () => {
  it("reports new hosts and permissions and changed credentials", () => {
    expect(
      agentAppApprovalChanges(
        {
          hosts: ["a.example"],
          credentials: [{ name: "KEY", label: "Key" }],
          agents: false,
          permissions: ["archive"],
        },
        {
          hosts: ["a.example", "b.example"],
          credentials: [{ name: "KEY", label: "Renamed" }],
          agents: true,
          permissions: ["archive", "transcription"],
        },
      ),
    ).toEqual({
      addedHosts: ["b.example"],
      removedHosts: [],
      credentialsChanged: false,
      agentsAdded: true,
      addedPermissions: ["transcription"],
    });
    expect(
      agentAppApprovalChanges(
        { hosts: ["a.example"], credentials: [], agents: true, permissions: ["archive"] },
        {
          hosts: [],
          credentials: [{ name: "TOKEN", label: "Token" }],
          agents: true,
          permissions: [],
        },
      ),
    ).toEqual({
      addedHosts: [],
      removedHosts: ["a.example"],
      credentialsChanged: true,
      agentsAdded: false,
      addedPermissions: [],
    });
  });
});

describe("agentAppBlockText", () => {
  it("rebuilds a block that parses back to the same app", () => {
    const app = {
      name: "Weather",
      description: "Forecast for a city",
      hosts: ["api.example.com"],
      credentials: [{ name: "API_KEY", label: "API key" }],
      agents: true,
      permissions: ["archive", "background"] as const,
      document: 'root = Stack([note])\nnote = Text("```")',
    };
    const text = agentAppBlockText(app);
    const fence = text.split("\n")[0]!;
    expect(fence).toBe("````openui-app");
    const body = text.slice(fence.length + 1, text.lastIndexOf("\n"));
    expect(parseAgentAppBlock(body)).toEqual(app);
  });
});

describe("readExportedAgentApp", () => {
  const app = {
    format: "t3-app",
    version: 1,
    name: "Chats",
    description: "",
    document: 'root = Text("ä")',
    hosts: [],
    credentials: [],
    agents: false,
    permissions: ["archive"],
  };
  const zip = (name: string, contents: string, method = 0) => {
    const [entry, bytes] = [name, contents].map((text) => new TextEncoder().encode(text));
    const head = new DataView(new ArrayBuffer(30));
    head.setUint32(0, 0x04034b50, true);
    head.setUint16(8, method, true);
    head.setUint32(18, bytes!.length, true);
    head.setUint16(26, entry!.length, true);
    return new Blob([head, entry!, bytes!, "everything else"]);
  };

  it("reads the app a file starts with, and no other file", async () => {
    const contents = { archive: false, records: 2, files: 1 };
    const withContents = JSON.stringify({ ...app, contents });
    expect(await readExportedAgentApp(zip("t3-app.json", withContents))).toEqual({
      ...app,
      contents,
    });
    // The first exports named no contents and all held an archive.
    const json = JSON.stringify(app);
    expect(await readExportedAgentApp(zip("t3-app.json", json))).toEqual({
      ...app,
      contents: { archive: true, records: 0, files: 0 },
    });
    for (const other of [
      zip("_chat.txt", json),
      zip("t3-app.json", json, 8),
      zip("t3-app.json", "{}"),
      new Blob(["no zip"]),
    ]) {
      expect(await readExportedAgentApp(other)).toBe("unreadable");
    }
    const later = JSON.stringify({ format: "t3-app", version: 2 });
    expect(await readExportedAgentApp(zip("t3-app.json", later))).toBe("newer");
  });
});
