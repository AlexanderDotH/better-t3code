import * as NodeProcess from "node:process";
import * as NodeAssert from "node:assert/strict";
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTest from "node:test";

import handle from "../index.mjs";

const binding =
  `---
schema: 1
project: Demo
base_branch: main
trust_level: 1
gates:
  G1: { reviewer: PO, auto_from_trust: 3 }
  G2: { reviewer: Architect, auto_from_trust: 3 }
  G3: { reviewer: Developer, auto_from_trust: 2, checks: [lint, test] }
  G4: { reviewer: Reviewer, auto_from_trust: 3 }
checks:
  lint: "echo lint"
  test: "echo test"
profiles:
  small: { required_gates: [G1, G3, G4], g3_checks: [lint] }
  standard: { required_gates: [G1, G2, G3, G4], g3_checks: [lint, test] }
  high: { required_gates: [G1, G2, G3, G4], g3_checks: [lint, test] }
jira:
  project: DEMO
  dir: .dev-project-ops/stories
  key_pattern: "DEMO-[0-9]+"
  flow:
    Story: [Todo, Development, Review, Done]
artifacts:
  spec: .dev-project-ops/specs
  plan: .dev-project-ops/plans
  reviews: .dev-governance/reviews
  gates: .dev-governance/gates
---
` + Array.from({ length: 8 }, (_, index) => "## " + (index + 1) + ". Demo\n\nExample\n").join("\n");
const ledger = `story: DEMO-1
branch: feature/DEMO-1-cart
profile: standard
required_gates: [G1, G2, G3, G4]
g3_checks: [lint, test]
created_at: 2026-03-01T10:00:00Z
gates:
    G1:
        passed_at: 2026-03-01T11:00:00Z
        by: Demo
        evidence: demo.md
`;
const serverVars = ["HOME", "PATH", "JIRA_EMAIL", "JIRA_BASE_URL", "JIRA_API_TOKEN"];
async function fixture(t) {
  const cwd = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-strivion-"));
  const home = NodePath.join(cwd, "home");
  const original = Object.fromEntries(serverVars.map((key) => [key, NodeProcess.env[key]]));
  t.after(async () => {
    for (const [k, v] of Object.entries(original)) {
      if (v === undefined) delete NodeProcess.env[k];
      else NodeProcess.env[k] = v;
    }
    await NodeFSP.rm(cwd, { recursive: true });
  });
  await NodeFSP.mkdir(home);
  await NodeFSP.mkdir(NodePath.join(cwd, ".dev-governance/gates"), { recursive: true });
  await NodeFSP.writeFile(NodePath.join(cwd, ".dev-governance/binding.md"), binding);
  await NodeFSP.writeFile(NodePath.join(cwd, ".dev-governance/gates/DEMO-1.yaml"), ledger);
  NodeProcess.env.HOME = home;
  NodeProcess.env.PATH = cwd + NodePath.delimiter + NodeProcess.env.PATH;
  const req = {
    cwd,
    threadId: "first",
    projectId: "demo",
    event: "open",
    branch: "feature/DEMO-1-cart",
    commit: "abcdef012345",
    issues: [
      { key: "DEMO-1", title: "A new cart", url: "https://issues.example.invalid/browse/DEMO-1" },
    ],
    storage: { chat: {}, project: {}, global: {} },
  };
  return req;
}

NodeTest.test(
  "each chat follows its own branch or pin, responds to file changes, and keeps story contents out of the prompt",
  async (t) => {
    const req = await fixture(t);
    NodeProcess.env.PATH = req.cwd;
    const event = (opts) => handle({ ...req, event: "context", ...opts });
    const pin = await event({ event: "action", action: "link", args: { key: "demo-2" } });
    NodeAssert.equal(pin.title, "DEMO-2");
    NodeAssert.match(pin.detail, /install the strivion cli/i);
    const other = { threadId: "second", storage: { ...req.storage, ...pin.storage } };
    NodeAssert.equal(JSON.parse((await event(other)).context).story, "DEMO-2");
    await NodeFSP.writeFile(
      NodePath.join(req.cwd, ".dev-governance/gates/DEMO-2.yaml"),
      ledger
        .replaceAll("DEMO-1", "DEMO-2")
        .replace("standard", "small")
        .replace("[G1, G2, G3, G4]", "[G1, G3, G4]"),
    );
    const mirror = NodePath.join(req.cwd, ".dev-project-ops/stories/DEMO-2/_orphans");
    await NodeFSP.mkdir(mirror, { recursive: true });
    await NodeFSP.writeFile(
      NodePath.join(mirror, "cart.md"),
      "---\nkey: DEMO-2\nsummary: 'Cart, revised'\nurl: https://issues.example.invalid/browse/DEMO-2\n---\nPrivate notes\n## Akzeptanzkriterien\nTest the cart",
    );
    const updated = await event({ ...other, event: "refresh" });
    NodeAssert.equal(updated.steps[1].state, "skipped");
    NodeAssert.equal(updated.steps[2].state, "active");
    NodeAssert.equal(JSON.parse(updated.context).title, "Cart, revised");
    NodeAssert.doesNotMatch(updated.context, /Private notes|Test the cart/);
    NodeAssert.match(updated.html, /Test the cart/);
    NodeAssert.match(
      (await event({ cwd: NodePath.join(req.cwd, "home"), event: "open" })).detail,
      /strivion init/,
    );
    const first = JSON.parse((await event()).context);
    NodeAssert.equal(first.story, "DEMO-1");
    NodeAssert.equal(first.next, "G2 · Architect");
    NodeAssert.equal(first.title, "A new cart");
    NodeAssert.equal(
      JSON.parse((await event({ branch: "feature/DEMO-3-new" })).context).story,
      "DEMO-3",
    );
    NodeAssert.equal((await event({ branch: "feature/DEMO-1-and-DEMO-3" })).context, undefined);
    NodeAssert.equal(JSON.parse((await event({ branch: "main" })).context).story, "DEMO-1");
    NodeAssert.equal((await event({ event: "action", action: "unlink" })).context, undefined);
    NodeAssert.equal(
      (await event({ ...other, event: "action", action: "follow" })).title,
      "DEMO-1",
    );
    await NodeFSP.appendFile(
      NodePath.join(req.cwd, ".dev-governance/gates/DEMO-1.yaml"),
      "    G2:\n        passed_at: 2026-03-01T11:30:00Z\n    G3:\n        passed_at: 2026-03-01T11:35:00Z\n        commit: abcdef0\n",
    );
    NodeAssert.equal(JSON.parse((await event()).context).next, "G4 · Reviewer");
    NodeAssert.match(
      JSON.parse((await event({ commit: "987654321" })).context).next,
      /Run G3 again/,
    );
    const invalid = await event({ event: "action", action: "link", args: { key: "../../DEMO-2" } });
    NodeAssert.match(invalid.result.error, /story key/);
  },
);

NodeTest.test(
  "commands require the original approval, never run a human gate and only pass arguments to Strivion",
  { skip: NodeProcess.platform === "win32" && "Uses a POSIX fixture for the Strivion CLI." },
  async (t) => {
    const req = await fixture(t);
    await NodeFSP.writeFile(
      NodePath.join(req.cwd, "strivion"),
      `#!/bin/sh
echo "$*" >> calls
echo "test passed" >&2
echo '{"ok":true}'
`,
      { mode: 0o755 },
    );
    const writes = [
      ["g3", {}, "gate pass G3 DEMO-1"],
      [
        "start",
        { profile: "small", base: "main" },
        "story start DEMO-1 --profile small --base main",
      ],
      [
        "profile",
        { profile: "high", by: "User", reason: "$(touch bad)" },
        "story profile DEMO-1 high --by User --reason $(touch bad)",
      ],
      ["reopen", { gate: "G2", reason: "New API" }, "gate reopen G2 DEMO-1 --reason New API"],
      ["done", {}, "done DEMO-1"],
    ];
    for (const [action, args, command] of writes) {
      const input = { ...req, action, args };
      const prepared = await handle({ ...input, event: "prepare" });
      NodeAssert.match(prepared.confirmation, /DEMO-1.*feature\/DEMO-1-cart/);
      const approved = { ...input, event: "action", fingerprint: prepared.fingerprint };
      for (const change of [
        { commit: "9876543" },
        { branch: "other/DEMO-1" },
        { fingerprint: undefined },
      ]) {
        NodeAssert.match((await handle({ ...approved, ...change })).result.error, /changed/);
      }
      const progress = [];
      NodeAssert.equal((await handle(approved, (line) => progress.push(line))).result.ok, true);
      NodeAssert.deepEqual(progress, ["test passed"]);
      NodeAssert.ok(
        (await NodeFSP.readFile(NodePath.join(req.cwd, "calls"), "utf8")).includes(
          "--json " + command,
        ),
      );
    }
    const prep = await handle({ ...req, event: "prepare", action: "done" });
    await NodeFSP.appendFile(
      NodePath.join(req.cwd, ".dev-governance/gates/DEMO-1.yaml"),
      "# changed\n",
    );
    NodeAssert.match(
      (await handle({ ...req, event: "action", action: "done", fingerprint: prep.fingerprint }))
        .result.error,
      /changed/,
    );
    for (const gate of ["G1", "G2", "G4"]) {
      const command = await handle({ ...req, event: "action", action: "handoff", args: { gate } });
      NodeAssert.ok(command.result.terminal.startsWith("strivion gate pass " + gate + " DEMO-1"));
    }
    NodeAssert.equal(
      (await NodeFSP.readFile(NodePath.join(req.cwd, "calls"), "utf8")).trim().split("\n").length,
      writes.length,
    );
    await NodeAssert.rejects(NodeFSP.readFile(NodePath.join(req.cwd, "bad")), { code: "ENOENT" });
  },
);

NodeTest.test(
  "installed CLI returns real gate, check and Jira JSON with only a local fake Jira endpoint",
  async (t) => {
    try {
      NodeChildProcess.execFileSync("strivion", ["--json", "version"], { stdio: "pipe" });
    } catch (error) {
      if (error.code === "ENOENT") return t.skip("Requires the Strivion CLI.");
      throw error;
    }
    const req = await fixture(t);
    NodeChildProcess.execFileSync("git", ["init", "-q", "-b", req.branch], { cwd: req.cwd });
    const issue = {
      key: "DEMO-1",
      fields: {
        summary: "Cart </script>",
        status: { name: "Todo" },
        issuetype: { name: "Story" },
        description: {
          type: "doc",
          version: 1,
          content: [
            { type: "paragraph", content: [{ type: "text", text: "A new cart" }] },
            {
              type: "heading",
              attrs: { level: 2 },
              content: [{ type: "text", text: "Acceptance criteria" }],
            },
            { type: "paragraph", content: [{ type: "text", text: "Cart remembers orders." }] },
          ],
        },
      },
    };
    const server = NodeHttp.createServer((request, response) => {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(
        JSON.stringify(request.url.includes("search") ? { issues: [issue], isLast: true } : issue),
      );
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    t.after(() => server.close());
    NodeProcess.env.JIRA_BASE_URL = "http://127.0.0.1:" + server.address().port;
    NodeProcess.env.JIRA_EMAIL = "developer@example.invalid";
    NodeProcess.env.JIRA_API_TOKEN = "test-fixture";
    const run = (action, args) => handle({ ...req, event: "action", action, args });
    const stories = await run("search", { text: "cart", status: "Todo", epic: "DEMO-10" });
    NodeAssert.deepEqual(stories.result, [
      { key: "DEMO-1", title: "Cart </script>", status: "Todo" },
    ]);
    const details = await run("details");
    NodeAssert.equal(details.result.notice, "");
    NodeAssert.equal(details.result.story.title, "Cart </script>");
    NodeAssert.equal(details.result.story.criteria, "Cart remembers orders.");
    NodeAssert.equal(details.result.gates[0].by, "Demo");
    NodeAssert.match(details.result.next, /^G2 · Architect · Plan/);
    NodeAssert.doesNotMatch(details.html, /Cart <\/script>/);
    NodeAssert.doesNotMatch(details.context, /Cart remembers orders/);
    NodeAssert.equal((await run("jira")).result.openUrl, req.issues[0].url);
    NodeAssert.deepEqual((await run("check", { only: "lint" })).result, { lint: "ok" });
    const human = await run("ask-agent", {
      key: "DEMO-1",
      branch: req.branch,
      commit: req.commit,
      gate: "G2",
    });
    NodeAssert.match(human.result.agentPrompt, /G2 · Architect/);
    NodeAssert.match(human.result.agentPrompt, /Plan/);
    await NodeFSP.writeFile(
      NodePath.join(req.cwd, ".dev-governance/binding.md"),
      binding.replace("echo lint", "echo cart.ts:38 validation-error >&2; exit 1"),
    );
    const failed = await run("check", { only: "lint" });
    NodeAssert.match(failed.result.error, /lint:failed/);
    NodeAssert.match(failed.result.error, /cart.ts:38 validation-error/);
    const prompt = (
      await run("ask-agent", {
        key: "DEMO-1",
        branch: req.branch,
        commit: req.commit,
        failedAction: "check",
      })
    ).result.agentPrompt;
    NodeAssert.match(prompt, /cart.ts:38 validation-error/);
  },
);

NodeTest.test(
  "G3 keeps a bounded diagnostic for the same checkout and never sends it as automatic context",
  { skip: NodeProcess.platform === "win32" && "Uses a POSIX fixture for the Strivion CLI." },
  async (t) => {
    const req = await fixture(t);
    const exe = NodePath.join(req.cwd, "strivion");
    await NodeFSP.writeFile(
      exe,
      `#!/bin/sh
echo "=== lint: echo should-not-be-exported" >&2
echo "API_TOKEN=example-sensitive-value" >&2
echo "src/cart.ts:45 missing type" >&2
echo '{"ok":false,"error":"G3 abgelehnt: Checks rot: map[lint:failed]"}'
exit 1
`,
      { mode: 0o755 },
    );
    const run = async () => {
      const prep = await handle({ ...req, event: "prepare", action: "g3" });
      return handle({ ...req, event: "action", action: "g3", fingerprint: prep.fingerprint });
    };
    const failure = (await run()).result.error;
    NodeAssert.match(failure, /lint:failed/);
    NodeAssert.match(failure, /src\/cart.ts:45/);
    NodeAssert.doesNotMatch(failure, /example-sensitive-value|should-not-be-exported/);
    const view = await handle({ ...req, event: "refresh" });
    NodeAssert.match(view.html, /src\/cart.ts:45/);
    NodeAssert.doesNotMatch(view.context, /missing type/);
    const ask = (change = {}) =>
      handle({
        ...req,
        event: "action",
        action: "ask-agent",
        args: {
          key: "DEMO-1",
          branch: req.branch,
          commit: req.commit,
          gate: "G3",
          failedAction: "g3",
        },
        ...change,
      });
    const prompt = (await ask()).result.agentPrompt;
    for (const token of [
      "DEMO-1",
      "G3",
      "standard",
      req.branch,
      req.commit,
      "lint:failed",
      "src/cart.ts:45",
      "confirmation",
    ])
      NodeAssert.ok(prompt.includes(token), token);
    NodeAssert.ok(prompt.length <= 4000);
    NodeAssert.doesNotMatch(prompt, /example-sensitive-value/);
    NodeAssert.match((await ask({ threadId: "other" })).result.error, /result changed/);
    NodeAssert.match((await ask({ commit: "other" })).result.error, /checkout changed/);
    await NodeFSP.writeFile(exe, "#!/bin/sh\necho '{\"ok\":true}'\n");
    NodeAssert.equal((await run()).result.ok, true);
    NodeAssert.match((await ask()).result.error, /result changed/);
  },
);
