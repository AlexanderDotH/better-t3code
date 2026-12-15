import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  EnvironmentId,
  ProjectId,
  ThreadId,
  type ExtensionPackage,
  type ExtensionsSnapshot,
} from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

const mocks = vi.hoisted(() => {
  const server = { version: 0 };
  const send = vi.fn();
  return {
    server,
    send,
    setup: (version: number) => {
      server.version = version;
      send.mockReset();
      send.mockResolvedValue({ _tag: "Success", value: {} });
    },
  };
});

const pkg: ExtensionPackage = {
  name: "example",
  version: "1.0.0",
  description: "",
  source: "local",
  publisher: "Example",
  digest: "123",
  history: [],
  manifest: {
    apiVersion: 1,
    entry: "index.js",
    title: "Example",
    permissions: ["Read files"],
    contributes: [],
    actions: [],
  },
};
const snapshot: ExtensionsSnapshot = {
  packages: [pkg],
  sources: [],
  statuses: [
    { name: "example", active: false, trusted: false, threads: [], progress: [], busy: false },
  ],
};
const environmentId = EnvironmentId.make("environment-1");
const thread = scopeThreadRef(environmentId, ThreadId.make("thread-1"));
const project = {
  environmentId,
  id: ProjectId.make("project-1"),
  title: "Shop",
  workspaceRoot: "/shop",
};

vi.mock(import("~/state/server"), async (original) => {
  const { Atom } = await import("effect/reactivity");
  const actual = await original();
  return {
    ...actual,
    serverEnvironment: {
      ...actual.serverEnvironment,
      configValueAtom: (() =>
        Atom.make(() => ({
          environment: { capabilities: { betterT3ExtensionsVersion: mocks.server.version } },
        }))) as never,
    },
  };
});
vi.mock(import("~/state/session"), async (original) => ({
  ...(await original()),
  useEnvironmentScope: () => true,
}));
vi.mock(import("~/state/entities"), async (original) => ({
  ...(await original()),
  useProject: ((ref: unknown) => (ref ? project : null)) as never,
  useProjects: (() => [project]) as never,
  useQuietThreadShell: (() => ({
    environmentId,
    projectId: project.id,
    lineage: { relationshipToParent: null },
  })) as never,
}));
vi.mock(import("~/state/environments"), async (original) => ({
  ...(await original()),
  useEnvironment: (() => ({ label: "Studio" })) as never,
}));
vi.mock(import("~/state/query"), async (original) => ({
  ...(await original()),
  useEnvironmentQuery: (() => ({
    data: snapshot,
    error: null,
    isPending: false,
    refresh: () => undefined,
  })) as never,
}));
vi.mock(import("~/state/use-atom-command"), () => ({
  useAtomCommand: (() => mocks.send) as never,
}));

import "~/index.css";
import { render } from "../../../test/render";
import { ChatExtensionsHost } from "./ChatExtensions";
import { ExtensionProjects } from "./ExtensionProjects";

const scope =
  "This enables the extension in all current and future chats in “Shop”, including scheduled ones.";

it.each([
  { version: 3, confirm: "Trust and enable in this project", target: { projectId: project.id } },
  { version: 2, confirm: "Trust and enable in this chat", target: {} },
])("asks for trust, then enables from a chat on version $version", async (row) => {
  mocks.setup(row.version);
  await using screen = await render(
    <ChatExtensionsHost thread={thread} onTerminal={() => undefined} />,
  );
  await screen.getByRole("button", { name: "Chat extensions" }).click();
  await page.getByRole("switch", { name: "Example" }).click();

  const dialog = page.getByRole("dialog", { name: "Trust Example?" });
  await expect.element(dialog.getByText("Read files")).toBeVisible();
  expect(dialog.getByText(scope).elements()).toHaveLength(row.version >= 3 ? 1 : 0);
  expect(mocks.send).not.toHaveBeenCalled();

  await dialog.getByRole("button", { name: row.confirm }).click();
  await vi.waitFor(() =>
    expect(mocks.send.mock.calls).toEqual([
      [
        {
          environmentId,
          input: {
            op: "activate",
            threadId: thread.threadId,
            ...row.target,
            name: "example",
            digest: "123",
          },
        },
      ],
    ]),
  );
});

it("asks for trust before a project switch enables an unapproved package", async () => {
  mocks.setup(3);
  await using screen = await render(
    <ExtensionProjects
      environmentId={environmentId}
      environment="Studio"
      pkg={pkg}
      status={snapshot.statuses[0]}
      disabled={false}
    />,
  );
  await screen.getByRole("switch", { name: "Shop" }).click();

  const dialog = page.getByRole("dialog", { name: "Trust Example?" });
  await expect.element(dialog.getByText(scope)).toBeVisible();
  expect(mocks.send).not.toHaveBeenCalled();

  await dialog.getByRole("button", { name: "Trust and enable in this project" }).click();
  await vi.waitFor(() =>
    expect(mocks.send.mock.calls).toEqual([
      [
        {
          environmentId,
          input: { op: "activate", projectId: project.id, name: "example", digest: "123" },
        },
      ],
    ]),
  );
});
