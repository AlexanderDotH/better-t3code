import * as NodeAssert from "node:assert/strict";
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTest from "node:test";

import { createHandler } from "../index.mjs";

const token = "ATATT-secret-token-value";
const credentials = `JIRA_BASE_URL=https://jira.example.invalid\nJIRA_EMAIL=alex@example.invalid\nJIRA_API_TOKEN="${token}"\nOTHER=1\n`;
const git = (cwd, ...args) =>
  NodeChildProcess.execFileSync(
    "git",
    ["-c", "user.name=Demo", "-c", "user.email=demo@example.invalid", ...args],
    { cwd, stdio: "pipe" },
  );
const issue = (number, summary = "Issue " + number, status = "To Do") => ({
  key: "LDS-" + number,
  fields: { summary, status: { name: status } },
});
const reply = (issues, isLast = true) => Response.json({ issues, isLast });
const hanging = (_url, { signal }) =>
  new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)));

async function fixture(t, { fetch = async () => reply([issue(1)]), map } = {}) {
  const root = await NodeFSP.realpath(
    await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-context-pack-")),
  );
  t.after(() => NodeFSP.rm(root, { recursive: true }));
  const path = (...parts) => NodePath.join(root, ...parts);
  for (const name of ["app", "wiki", "infra"]) {
    await NodeFSP.mkdir(path(name, "src"), { recursive: true });
    git(path(name), "init", "-q", "-b", "main");
    git(path(name), "commit", "-q", "--allow-empty", "-m", "init");
  }
  await NodeFSP.writeFile(path("wiki", "AGENTS.md"), "# Wiki");
  await NodeFSP.writeFile(path("jira.env"), credentials);
  const mapFile = path("projects.json");
  const write = (data) =>
    NodeFSP.writeFile(mapFile, typeof data === "string" ? data : JSON.stringify(data));
  const standard = {
    jiraEnv: path("jira.env"),
    sources: ["Mail: MCP outlook-local"],
    projects: [
      {
        path: path("app"),
        about: "Dienstreisen als Webanwendung",
        jira: "LDS",
        knowledge: [{ path: path("wiki"), start: "AGENTS.md", has: "Vertrag und Protokolle" }],
        related: [path("infra")],
      },
      { path: path("wiki"), about: "Wissensbasis", jira: "LDS" },
      { path: path("infra"), about: "Server und Zugangswege" },
    ],
  };
  if (map !== null) await write(map ?? standard);
  const clock = { now: Date.parse("2026-12-15T12:00:00Z") };
  const calls = [];
  const handle = createHandler({
    mapFile,
    now: () => clock.now,
    fetch: (url, init) => {
      calls.push({ url, init });
      return fixtureState.fetch(url, init);
    },
  });
  const fixtureState = { fetch };
  const outputs = [];
  const send = async (event, extra = {}) => {
    const response = await handle(
      {
        event,
        threadId: "chat",
        projectId: "project",
        cwd: path("app"),
        branch: "main",
        commit: "a1",
        issues: [],
        storage: { chat: {}, project: {}, global: {} },
        ...extra,
      },
      (line) => outputs.push(line),
    );
    outputs.push(response);
    return response;
  };
  const lookup = async (project, extra) =>
    (await send("action", { action: "lookup", args: project ? { project } : {}, ...extra })).result;
  return { path, write, standard, clock, calls, send, lookup, outputs, state: fixtureState };
}

NodeTest.test(
  "a repository chat gets purpose, knowledge, related repositories, issues and sources",
  async (t) => {
    const title = "Antrag\u0000 speichern\nund " + "x".repeat(200);
    const fx = await fixture(t, { fetch: async () => reply([issue(7, title, "In Progress")]) });
    await fx.lookup("app");
    const { context } = await fx.send("context", { cwd: fx.path("app", "src") });
    NodeAssert.match(context, /Purpose: Dienstreisen als Webanwendung/);
    NodeAssert.ok(context.includes(`- ${fx.path("wiki")} (start: AGENTS.md): Vertrag und`));
    NodeAssert.ok(context.includes(`- ${fx.path("infra")}: Server und Zugangswege`));
    NodeAssert.match(context, /Jira project: LDS/);
    NodeAssert.match(context, /as of 2026-12-15 \d\d:\d\d/);
    const line = context.split("\n").find((row) => row.includes("LDS-7"));
    NodeAssert.match(line, /^- LDS-7 \[In Progress\] Antrag speichern und x+…$/);
    NodeAssert.equal(line.length, "- LDS-7 [In Progress] ".length + 80);
    NodeAssert.match(context, /Mail: MCP outlook-local/);

    const status = await fx.send("refresh");
    NodeAssert.equal(status.title, "Context Pack");
    NodeAssert.match(status.detail, /^app · 1 knowledge source · 1 issue · Jira \d\d:\d\d$/);

    const url = new URL(fx.calls[0].url);
    NodeAssert.equal(
      url.origin + url.pathname,
      "https://jira.example.invalid/rest/api/3/search/jql",
    );
    NodeAssert.equal(
      url.searchParams.get("jql"),
      'project = "LDS" AND assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC',
    );
    NodeAssert.equal(url.searchParams.get("maxResults"), "8");
  },
);

NodeTest.test("the context stays under its cap and ends on whole lines", async (t) => {
  const fx = await fixture(t);
  const many = (n, make) => Array.from({ length: n }, (_, i) => make(i));
  await fx.write({
    ...fx.standard,
    sources: many(20, (i) => `Quelle ${i} ` + "s".repeat(300)),
    projects: [
      {
        path: fx.path("app"),
        about: "a".repeat(900),
        knowledge: many(30, (i) => ({ path: fx.path("k" + i), has: "h".repeat(900) })),
        related: many(30, (i) => fx.path("r" + i)),
      },
      ...many(80, (i) => ({ path: fx.path("repo-" + i), about: "b".repeat(90), jira: "LDS" })),
    ],
  });
  for (const cwd of [fx.path("app"), fx.path()]) {
    const { context } = await fx.send("context", { cwd });
    NodeAssert.ok(context.length > 1000 && context.length <= 2800, String(context.length));
    NodeAssert.match(context, /\(shortened\)/);
    const rows = context.split("\n").filter((line) => line.startsWith("- "));
    NodeAssert.ok(rows.length > 3);
    for (const row of rows) NodeAssert.match(row, /(?:…|\))$/);
  }
});

NodeTest.test("a folder with mapped repositories lists all of them without Jira", async (t) => {
  const fx = await fixture(t);
  const projects = Array.from({ length: 20 }, (_, i) => ({
    path: fx.path("repository-number-" + i),
    about: `Zweck ${i} ` + "Beschreibung ".repeat(6),
    jira: "LDS",
    knowledge: [{ path: fx.path("wiki") }],
  }));
  await fx.write({ ...fx.standard, projects });
  const open = await fx.send("open", { cwd: fx.path() });
  NodeAssert.match(open.detail, /20 repositories$/);
  const { context } = await fx.send("context", { cwd: fx.path() });
  NodeAssert.ok(context.length <= 2800);
  for (let i = 0; i < 20; i++)
    NodeAssert.match(
      context,
      new RegExp(`- repository-number-${i} \\[LDS\\]: Zweck ${i} .*\\(wiki`),
    );
  NodeAssert.match(context, /Mail: MCP outlook-local/);
  NodeAssert.match(context, /action lookup/);
  NodeAssert.equal(fx.calls.length, 0);
});

NodeTest.test("a worktree maps to the repository it belongs to", async (t) => {
  const fx = await fixture(t);
  git(fx.path("app"), "worktree", "add", "-q", fx.path("elsewhere"), "-b", "feature");
  await NodeFSP.mkdir(fx.path("elsewhere", "src"));
  const { context } = await fx.send("context", { cwd: fx.path("elsewhere", "src") });
  NodeAssert.ok(context.startsWith(`Repository: app (${fx.path("app")})`));
  NodeAssert.ok(context.includes(`Git worktree of it: ${fx.path("elsewhere")}`));
  NodeAssert.equal((await fx.lookup(fx.path("elsewhere"))).projects[0].name, "app");
});

NodeTest.test("a worktree inside another mapped repository still maps to its own", async (t) => {
  const fx = await fixture(t);
  git(fx.path("app"), "worktree", "add", "-q", fx.path("wiki", "app-copy"), "-b", "feature");
  const { context } = await fx.send("context", { cwd: fx.path("wiki", "app-copy") });
  NodeAssert.match(context, /^Repository: app /);
});

NodeTest.test(
  "the block is sent once, after a change and after ten further messages",
  async (t) => {
    const fx = await fixture(t, { fetch: async () => reply([issue(1), issue(2)]) });
    await fx.lookup("app");
    const sent = async (extra) => (await fx.send("context", extra)).context !== undefined;
    NodeAssert.equal(await sent(), true);
    await fx.send("close");
    for (let i = 0; i < 10; i++) NodeAssert.equal(await sent(), false, "message " + i);
    NodeAssert.equal(await sent(), true);
    NodeAssert.equal(await sent(), false);
    NodeAssert.equal(await sent({ threadId: "other" }), true);

    // New data with the same issues in another order is no news.
    fx.state.fetch = async () => reply([issue(2), issue(1)]);
    fx.clock.now += 6 * 60_000;
    await fx.lookup("app");
    NodeAssert.equal(fx.calls.length, 2);
    NodeAssert.equal(await sent(), false);

    fx.state.fetch = async () => reply([issue(2), issue(1, "Issue 1", "In Progress")]);
    fx.clock.now += 6 * 60_000;
    await fx.lookup("app");
    const { context } = await fx.send("context");
    NodeAssert.match(context, /LDS-1 \[In Progress\]/);
    NodeAssert.equal(await sent(), false);

    fx.standard.projects[0].about = "Neuer Zweck";
    await fx.write(fx.standard);
    NodeAssert.match((await fx.send("context")).context, /Neuer Zweck/);
  },
);

NodeTest.test("a hanging Jira delays neither events nor context", async (t) => {
  const fx = await fixture(t, { fetch: hanging });
  for (const event of ["open", "refresh", "message", "settled", "branch", "context"]) {
    // oxlint-disable-next-line t3code/no-wall-clock-in-tests -- the host kills a slow extension, so elapsed time is the contract
    const started = performance.now();
    const response = await fx.send(event);
    // oxlint-disable-next-line t3code/no-wall-clock-in-tests -- see above
    NodeAssert.ok(performance.now() - started < 1000, event);
    if (event === "context") NodeAssert.match(response.context, /not loaded/);
    else NodeAssert.match(response.detail, /Jira loading/);
  }
  NodeAssert.equal(fx.calls.length, 1);
});

NodeTest.test("context never starts a Jira request", async (t) => {
  const fx = await fixture(t);
  // Each round reads the files again, which gives a wrongly started request time to show up.
  for (let i = 0; i < 5; i++) {
    await fx.send("context");
    fx.clock.now += 6 * 60_000;
  }
  NodeAssert.equal(fx.calls.length, 0);
});

NodeTest.test(
  "Jira is asked every five minutes at most and failures keep the old issues",
  async (t) => {
    const fx = await fixture(t);
    await Promise.all([fx.lookup("app"), fx.lookup("wiki"), fx.send("refresh")]);
    NodeAssert.equal(fx.calls.length, 1);
    fx.clock.now += 4 * 60_000;
    await fx.lookup("app");
    NodeAssert.equal(fx.calls.length, 1);

    fx.state.fetch = async () => new Response("<b>" + token + "</b>", { status: 401 });
    fx.clock.now += 2 * 60_000;
    const { jira } = (await fx.lookup("app")).projects[0];
    NodeAssert.equal(jira.error, "HTTP 401");
    NodeAssert.equal(jira.openIssuesOfUser[0].key, "LDS-1");
    fx.clock.now += 4 * 60_000;
    const { detail } = await fx.send("refresh");
    NodeAssert.match(detail, /1 issue · Jira \d\d:\d\d · Jira: HTTP 401$/);
    NodeAssert.equal(fx.calls.length, 2);
  },
);

NodeTest.test("the project store fills a new process and is written only on change", async (t) => {
  const fx = await fixture(t);
  await fx.lookup("app");
  const { storage } = await fx.send("refresh");
  NodeAssert.deepEqual(Object.keys(storage), ["project"]);
  const stored = { storage: { chat: {}, global: {}, project: storage.project } };
  NodeAssert.equal((await fx.send("refresh", stored)).storage, undefined);

  const next = await fixture(t, { fetch: hanging });
  NodeAssert.match((await next.send("context", stored)).context, /- LDS-1 \[To Do\] Issue 1/);
  next.clock.now += 10 * 60_000;
  const broken = { storage: { chat: {}, global: {}, project: { jira: { key: "x", issues: 3 } } } };
  NodeAssert.ok((await next.send("refresh", broken)).detail);
});

NodeTest.test("the token is in no output, whatever Jira or the credentials file do", async (t) => {
  const fx = await fixture(t);
  const basic = Buffer.from(`alex@example.invalid:${token}`).toString("base64");
  const round = async () => {
    fx.clock.now += 6 * 60_000;
    const { projects } = await fx.lookup("LDS");
    for (const event of ["open", "refresh", "context"]) await fx.send(event);
    return projects[0].jira.error;
  };
  NodeAssert.equal(await round(), undefined);
  NodeAssert.equal(fx.calls[0].init.headers.authorization, "Basic " + basic);
  const failures = [
    [async () => new Response(token, { status: 500 }), "HTTP 500"],
    [async () => new Response(token), "unexpected reply"],
    [async () => Response.json({ errorMessages: [basic] }), "unexpected reply"],
    [async () => Promise.reject(new TypeError("fetch failed " + basic)), "not reachable"],
  ];
  for (const [fetch, expected] of failures) {
    fx.state.fetch = fetch;
    NodeAssert.equal(await round(), expected);
  }
  const requests = fx.calls.length;
  const files = [
    [`JIRA_BASE_URL=http://jira.example.invalid\nJIRA_EMAIL=a\nJIRA_API_TOKEN=${token}`, /https/],
    [`JIRA_BASE_URL=https://a:${token}@x.invalid\nJIRA_EMAIL=a\nJIRA_API_TOKEN=${token}`, /https/],
    [`JIRA_BASE_URL=https://x.invalid\nJIRA_EMAIL=\nJIRA_API_TOKEN=${token}`, /incomplete/],
  ];
  for (const [text, expected] of files) {
    await NodeFSP.writeFile(fx.path("jira.env"), text);
    NodeAssert.match(await round(), expected);
  }
  NodeAssert.equal(fx.calls.length, requests);
  const all = JSON.stringify(fx.outputs);
  NodeAssert.ok(!all.includes(token) && !all.includes(basic));
});

NodeTest.test("an unmapped repository is described from its checkout", async (t) => {
  const fx = await fixture(t);
  await fx.write({ ...fx.standard, projects: [] });
  git(
    fx.path("app"),
    "remote",
    "add",
    "origin",
    `https://oauth2:${token}@git.example.invalid/a/b.git`,
  );
  await NodeFSP.mkdir(fx.path("app", ".dev-governance"));
  await NodeFSP.writeFile(
    fx.path("app", ".dev-governance", "binding.md"),
    '---\nproject: Other\njira:\n  project: LDS\n  key_pattern: "LDS-[0-9]+"\nconfluence:\n  space: ""\n---\n',
  );
  await NodeFSP.writeFile(fx.path("app", "README.md"), "# App");
  NodeAssert.match((await fx.send("open")).detail, /^app · not in the project map/);
  const { context } = await fx.send("context");
  NodeAssert.match(context, /Git remote: https:\/\/git\.example\.invalid\/a\/b\.git/);
  NodeAssert.match(context, /Documentation: README\.md/);
  NodeAssert.match(context, /Jira project: LDS/);
  NodeAssert.ok(!JSON.stringify(fx.outputs).includes(token));
});

NodeTest.test("a missing or broken map is reported and replaced by the checkout", async (t) => {
  const fx = await fixture(t, { map: null });
  NodeAssert.match((await fx.send("open")).detail, /projects\.json: not found · app/);
  NodeAssert.match((await fx.send("context")).context, /^Repository: app/);
  await fx.write(`{ "jiraEnv": "${token}", `);
  NodeAssert.match((await fx.send("refresh")).detail, /invalid JSON · app/);
  await fx.write({ projects: "none" });
  NodeAssert.match((await fx.send("refresh")).detail, /no projects list · app/);
  await fx.write({ projects: [null, { about: "x" }, { path: fx.path("app"), knowledge: 5 }] });
  NodeAssert.match((await fx.send("refresh")).detail, /2 without a path · app · 0 knowledge/);
  NodeAssert.ok(!JSON.stringify(fx.outputs).includes(token));
  await fx.write(fx.standard);
  NodeAssert.match((await fx.send("refresh")).detail, /^app · 1 knowledge source/);
});

NodeTest.test("lookup finds a repository by name, path or Jira key", async (t) => {
  const fx = await fixture(t);
  const names = async (query) => (await fx.lookup(query)).projects.map(({ name }) => name);
  NodeAssert.deepEqual(await names(), ["app", "wiki", "infra"]);
  NodeAssert.deepEqual(await names("APP"), ["app"]);
  NodeAssert.deepEqual(await names("lds"), ["app", "wiki"]);
  NodeAssert.deepEqual(await names("inf"), ["infra"]);
  NodeAssert.deepEqual(await names(fx.path("wiki", "src")), ["wiki"]);
  const [app] = (await fx.lookup("app")).projects;
  NodeAssert.equal(app.knowledge[0].start, fx.path("wiki", "AGENTS.md"));
  NodeAssert.equal(app.jira.openIssuesOfUser.length, 1);
  const unknown = await fx.lookup("nothing");
  NodeAssert.match(unknown.message, /nothing/);
  NodeAssert.deepEqual(unknown.names, ["app", "wiki", "infra"]);
});
