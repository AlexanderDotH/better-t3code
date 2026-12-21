import * as NodeProcess from "node:process";
import * as NodeAssert from "node:assert/strict";
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTest from "node:test";

import handle, { gateRunning } from "../index.mjs";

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
const serverVars = [
  "HOME",
  "PATH",
  "JIRA_EMAIL",
  "JIRA_BASE_URL",
  "JIRA_API_TOKEN",
  "T3_MODEL_URL",
  "T3_MODEL_TOKEN",
];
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
  "commands require the original approval and reviewer handoffs never pass a gate",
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
        { profile: "standard", current: true },
        "story start DEMO-1 --profile standard --no-branch",
      ],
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
    for (const change of [{ base: "main" }, { local: true }]) {
      const bad = await handle({
        ...req,
        event: "prepare",
        action: "start",
        args: { profile: "small", current: true, ...change },
      });
      NodeAssert.match(bad.result.error, /branch option/);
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
  "personal approvals bind the evidence and edits report a failed second step",
  { skip: NodeProcess.platform === "win32" && "Uses a POSIX fixture for the Strivion CLI." },
  async (t) => {
    const req = await fixture(t);
    const manifest = JSON.parse(
      await NodeFSP.readFile(new URL("../package.json", import.meta.url), "utf8"),
    );
    const request = manifest.betterT3.actions.find((item) => item.id === "gate-request");
    NodeAssert.equal(request.kind, "write");
    NodeAssert.equal(request.agent, true);
    NodeAssert.ok(!manifest.betterT3.actions.find((item) => item.id === "approval-name").agent);
    for (const id of ["gate-approve", "gate-edit", "g2-generate"]) {
      const action = manifest.betterT3.actions.find((item) => item.id === id);
      NodeAssert.equal(action.kind, "write");
      NodeAssert.ok(!action.agent);
    }
    const preview = manifest.betterT3.actions.find((item) => item.id === "g4-review");
    NodeAssert.equal(preview.kind, "local");
    NodeAssert.ok(!preview.agent);
    NodeAssert.ok(manifest.betterT3.permissions.includes("models"));
    await NodeFSP.writeFile(
      NodePath.join(req.cwd, "strivion"),
      `#!/bin/sh
echo "$*" >> calls
if [ "$3" = reopen ] && [ -f change-plan ]; then
  echo "Revised" >> .dev-project-ops/plans/DEMO-1.md
fi
if [ "$3" = pass ]; then
  echo '{"ok":false,"error":"Review incomplete"}'
  exit 1
fi
echo '{"ok":true}'
`,
      { mode: 0o755 },
    );
    const evidence = ".dev-project-ops/plans/DEMO-1.md";
    const path = NodePath.join(req.cwd, evidence);
    await NodeFSP.mkdir(NodePath.dirname(path), { recursive: true });
    await NodeFSP.writeFile(path, "Plan");
    const args = { gate: "G2", by: "Alex", evidence };
    const prepare = (change) =>
      handle({ ...req, event: "prepare", action: "gate-approve", args: { ...args, ...change } });
    for (const change of [
      { gate: "G1" },
      { gate: "G4" },
      { by: "" },
      { evidence: "../other.md" },
      { evidence: evidence + ".missing" },
    ])
      NodeAssert.ok((await prepare(change)).result.error);
    const approved = await prepare({});
    NodeAssert.match(approved.confirmation, /gate pass G2 DEMO-1 --by Alex/);
    await NodeFSP.writeFile(path, "Changed plan");
    const stale = await handle({
      ...req,
      event: "action",
      action: "gate-approve",
      args,
      fingerprint: approved.fingerprint,
    });
    NodeAssert.match(stale.result.error, /changed/);
    await NodeFSP.appendFile(
      NodePath.join(req.cwd, ".dev-governance/gates/DEMO-1.yaml"),
      "    G2:\n        passed_at: 2026-03-01T11:30:00Z\n        by: Demo\n    G3:\n        passed_at: 2026-03-01T11:40:00Z\n",
    );
    const edit = { ...req, action: "gate-edit", args: { ...args, reason: "Correction" } };
    const prepared = await handle({ ...edit, event: "prepare" });
    NodeAssert.match(prepared.confirmation, /stay open: G3/);
    const result = await handle({ ...edit, event: "action", fingerprint: prepared.fingerprint });
    NodeAssert.match(result.result.error, /G2 reopened.*Review incomplete/);
    await NodeFSP.writeFile(NodePath.join(req.cwd, "change-plan"), "");
    const changed = await handle({ ...edit, event: "action", fingerprint: prepared.fingerprint });
    NodeAssert.match(changed.result.error, /G2 reopened.*evidence changed/);
    NodeAssert.deepEqual(
      (await NodeFSP.readFile(NodePath.join(req.cwd, "calls"), "utf8")).trim().split("\n"),
      [
        "--json gate reopen G2 DEMO-1 --reason Correction",
        "--json gate pass G2 DEMO-1 --by Alex --evidence " + evidence,
        "--json gate reopen G2 DEMO-1 --reason Correction",
      ],
    );
  },
);

NodeTest.test(
  "a gate request uses the chat name and needs fresh approval for the active gate and evidence",
  async (t) => {
    const req = await fixture(t);
    const local = (action, args) => handle({ ...req, event: "action", action, args });
    const name = await local("approval-name", { by: "Ada Demo" });
    req.storage.chat = name.storage.chat;
    const pin = await local("link", { key: "DEMO-1" });
    NodeAssert.equal(pin.storage.chat.approvalName, "Ada Demo");
    req.storage.chat = pin.storage.chat;
    const context = JSON.parse((await handle({ ...req, event: "context" })).context);
    NodeAssert.equal(context.requestApproval.action, "gate-request");
    NodeAssert.deepEqual(context.requestApproval.args, { gate: "G2" });
    NodeAssert.ok(!JSON.stringify(context).includes("Ada Demo"));
    const path = NodePath.join(req.cwd, ".dev-project-ops/plans/DEMO-1.md");
    await NodeFSP.mkdir(NodePath.dirname(path), { recursive: true });
    await NodeFSP.writeFile(path, "Plan version 1");
    const input = { ...req, action: "gate-request", args: { gate: "G2" } };
    const prepare = (args) =>
      handle({ ...input, event: "prepare", args: { ...input.args, ...args } });
    for (const args of [
      { gate: "G3" },
      { gate: "G1" },
      { by: "Another reviewer" },
      { reviewId: "other" },
    ]) {
      NodeAssert.ok((await prepare(args)).result.error);
    }
    const approval = await prepare({});
    NodeAssert.match(approval.confirmation, /complete G2 for DEMO-1 on your behalf/);
    NodeAssert.match(
      approval.confirmation,
      /--by "Ada Demo" --evidence .dev-project-ops[/\\]plans[/\\]DEMO-1.md/,
    );
    const apply = (fingerprint) => handle({ ...input, event: "action", fingerprint });
    NodeAssert.match((await apply()).result.error, /changed/);
    req.storage.chat.approvalName = "Bea Demo";
    NodeAssert.match((await apply(approval.fingerprint)).result.error, /changed/);
    req.storage.chat.approvalName = "Ada Demo";
    await NodeFSP.writeFile(path, "Plan version 2");
    NodeAssert.match((await apply(approval.fingerprint)).result.error, /changed/);
    const clear = await local("approval-name", { by: "" });
    NodeAssert.equal(clear.storage.chat.approvalName, "");
    NodeAssert.equal(clear.storage.chat.key, "DEMO-1");
  },
);

NodeTest.test(
  "G2 finds a related checkout’s actual plan and confirms only that checkout with unchanged evidence",
  { skip: NodeProcess.platform === "win32" && "Uses a POSIX fixture for the Strivion CLI." },
  async (t) => {
    const req = await fixture(t);
    const local = await NodeFSP.realpath(req.cwd);
    const target = NodePath.join(local, "home", "related");
    await NodeFSP.mkdir(target);
    const chat = NodePath.join(local, "chat");
    await NodeFSP.mkdir(chat);
    req.cwd = chat;
    req.branch = "feature/DEMO-1-cart";
    for (const cwd of [chat, target]) {
      const git = (...args) =>
        NodeChildProcess.execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
      git("init", "-q", "-b", req.branch);
      git(
        "-c",
        "user.name=Demo",
        "-c",
        "user.email=demo@example.invalid",
        "commit",
        "-qm",
        "base",
        "--allow-empty",
      );
      if (cwd === chat) req.commit = git("rev-parse", "HEAD");
      await NodeFSP.mkdir(NodePath.join(cwd, ".dev-governance/gates"), { recursive: true });
      await NodeFSP.writeFile(NodePath.join(cwd, ".dev-governance/binding.md"), binding);
      await NodeFSP.writeFile(
        NodePath.join(cwd, ".dev-governance/gates/DEMO-1.yaml"),
        cwd === chat ? ledger : ledger.replace("standard", "high"),
      );
    }
    const relative = ".dev-project-ops/plans/DEMO-1-cart.md";
    const path = NodePath.join(target, relative);
    await NodeFSP.mkdir(NodePath.dirname(path), { recursive: true });
    await NodeFSP.writeFile(path, "Plan");
    await NodeFSP.writeFile(
      NodePath.join(target, ".dev-project-ops/plans/DEMO-11.md"),
      "Other ticket",
    );
    const find = async () =>
      (await handle({ ...req, event: "action", action: "find-plans" })).result.plans;
    NodeAssert.deepEqual(await find(), []);
    const mapping = NodePath.join(local, "home", ".t3/context/projects.json");
    await NodeFSP.mkdir(NodePath.dirname(mapping), { recursive: true });
    await NodeFSP.writeFile(
      mapping,
      JSON.stringify({
        projects: [
          { path: chat, jira: "DEMO", related: ["~/related"] },
          { path: "~/related", jira: "DEMO" },
        ],
      }),
    );
    NodeAssert.deepEqual(await find(), [{ path, cwd: target, project: "Demo", profile: "high" }]);
    const input = {
      ...req,
      action: "gate-approve",
      args: { by: "Ada Demo", gate: "G2", evidence: path },
    };
    const prepared = await handle({ ...input, event: "prepare" });
    NodeAssert.ok(prepared.confirmation.includes(path));
    NodeAssert.match(prepared.confirmation, /Demo \(high\)/);
    const apply = () => handle({ ...input, event: "action", fingerprint: prepared.fingerprint });
    await NodeFSP.writeFile(path, "New plan");
    NodeAssert.match((await apply()).result.error, /changed/);
    await NodeFSP.writeFile(path, "Plan");
    await NodeFSP.writeFile(
      NodePath.join(local, "strivion"),
      `#!/bin/sh
echo "$*" > calls
echo '{"ok":true}'
`,
      { mode: 0o755 },
    );
    const result = await apply();
    NodeAssert.equal(result.result.approvedPlan, path);
    NodeAssert.equal(
      await NodeFSP.readFile(NodePath.join(target, "calls"), "utf8"),
      "--json gate pass G2 DEMO-1 --by Ada Demo --evidence " + relative + "\n",
    );
    await NodeAssert.rejects(NodeFSP.stat(NodePath.join(chat, "calls")), { code: "ENOENT" });
    await NodeFSP.appendFile(
      NodePath.join(target, ".dev-governance/gates/DEMO-1.yaml"),
      `    G2:
        passed_at: 2026-03-01T11:30:00Z
        evidence: ${relative}
`,
    );
    NodeAssert.equal((await find())[0].passed, true);
    NodeAssert.match((await apply()).result.error, /already passed/);
    const localPlan = NodePath.join(chat, ".dev-project-ops/plans/DEMO-1.md");
    await NodeFSP.mkdir(NodePath.dirname(localPlan), { recursive: true });
    await NodeFSP.writeFile(localPlan, "Local plan");
    NodeAssert.deepEqual(
      (await find()).map((item) => item.path),
      [localPlan],
    );
    NodeAssert.match((await apply()).result.error, /unavailable/);
    const current = await handle({
      ...input,
      event: "prepare",
      args: { ...input.args, evidence: localPlan },
    });
    NodeAssert.match(current.confirmation, /--evidence .dev-project-ops\/plans\/DEMO-1.md/);
  },
);

NodeTest.test(
  "G2 generates once after confirmation and only passes the new plan for the same checkout",
  { skip: NodeProcess.platform === "win32" && "Uses a POSIX fixture for the Strivion CLI." },
  async (t) => {
    const req = await fixture(t);
    const { cwd } = req;
    const git = (...args) =>
      NodeChildProcess.execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
    git("init", "-q", "-b", req.branch);
    git(
      "-c",
      "user.name=Demo",
      "-c",
      "user.email=demo@example.invalid",
      "commit",
      "-qm",
      "base",
      "--allow-empty",
    );
    req.commit = git("rev-parse", "HEAD");
    const dir = NodePath.join(cwd, ".dev-project-ops/stories/DEMO-1");
    await NodeFSP.mkdir(dir, { recursive: true });
    await NodeFSP.writeFile(
      NodePath.join(dir, "story.md"),
      "---\nkey: DEMO-1\nsummary: Cart\n---\nKeep orders.\n## Acceptance criteria\nRestore the cart\n## Comments\nPrivate message",
    );
    const evidence = ".dev-project-ops/plans/cart/DEMO-1.md";
    const file = NodePath.join(cwd, evidence);
    const calls = NodePath.join(cwd, "calls");
    await NodeFSP.writeFile(
      NodePath.join(cwd, "strivion"),
      `#!/bin/sh
test -s "${evidence}" && test -z "$T3_MODEL_TOKEN" || exit 1
echo "$*" >> calls
echo '{"ok":true}'
`,
      { mode: 0o755 },
    );
    NodeProcess.env.T3_MODEL_URL = "http://127.0.0.1/internal/model/complete";
    NodeProcess.env.T3_MODEL_TOKEN = "test-only";
    const plan = {
      language: "de",
      goal: "Warenkorb erhalten",
      steps: ["Bestellungen speichern"],
      tests: ["Warenkorb neu laden"],
      risks: ["Datenverlust"],
    };
    let answer = {};
    let beforeReply = () => {};
    const model = t.mock.method(globalThis, "fetch", async (_url, init) => {
      const { projectId, prompt } = JSON.parse(init.body);
      NodeAssert.equal(projectId, req.projectId);
      NodeAssert.deepEqual(JSON.parse(prompt), {
        key: "DEMO-1",
        title: "Cart",
        description: "Keep orders.",
        criteria: "Restore the cart",
        profile: "standard",
        checks: ["lint", "test"],
      });
      await beforeReply();
      return Response.json({ text: JSON.stringify(answer) });
    });
    const input = {
      ...req,
      event: "prepare",
      action: "g2-generate",
      args: { by: "Ada Demo", gate: "G2", evidence },
    };
    const prepared = await handle(input);
    NodeAssert.match(prepared.confirmation, /gate pass G2 DEMO-1 --by "Ada Demo"/);
    NodeAssert.deepEqual(await handle(input), prepared);
    const apply = (fingerprint) => handle({ ...input, event: "action", fingerprint });
    NodeAssert.match((await apply("stale")).result.error, /changed/);
    NodeAssert.equal(model.mock.callCount(), 0);
    NodeAssert.match((await apply(prepared.fingerprint)).result.error, /incomplete plan/);
    await NodeAssert.rejects(NodeFSP.stat(file), { code: "ENOENT" });
    answer = plan;
    beforeReply = () => git("switch", "-qc", "other");
    NodeAssert.match((await apply(prepared.fingerprint)).result.error, /checkout changed/);
    git("switch", "-q", req.branch);
    beforeReply = async () => {
      await NodeFSP.mkdir(NodePath.dirname(file), { recursive: true });
      await NodeFSP.writeFile(file, "My plan");
    };
    NodeAssert.match((await apply(prepared.fingerprint)).result.error, /already exists/);
    NodeAssert.equal(await NodeFSP.readFile(file, "utf8"), "My plan");
    NodeAssert.match((await handle(input)).result.error, /already exists/);
    await NodeAssert.rejects(NodeFSP.stat(calls), { code: "ENOENT" });
    await NodeFSP.unlink(file);
    beforeReply = () => {};
    const result = await apply(prepared.fingerprint);
    NodeAssert.equal(result.result.ok, true, result.result.error);
    NodeAssert.equal(result.storage.chat.approvalName, "Ada Demo");
    const saved = await NodeFSP.readFile(file, "utf8");
    NodeAssert.match(saved, /# DEMO-1 · Cart/);
    NodeAssert.match(saved, /## Umsetzung\n\n1. Bestellungen speichern/);
    NodeAssert.match(saved, /Warenkorb neu laden/);
    NodeAssert.equal(
      await NodeFSP.readFile(calls, "utf8"),
      "--json gate pass G2 DEMO-1 --by Ada Demo --evidence " + evidence + "\n",
    );
    NodeAssert.match((await apply(prepared.fingerprint)).result.error, /already exists/);
    NodeAssert.equal(model.mock.callCount(), 4);
  },
);

NodeTest.test(
  "G4 previews a review of the checked commit and creates exactly that report only on approval",
  { skip: NodeProcess.platform === "win32" && "Uses a POSIX fixture for the Strivion CLI." },
  async (t) => {
    const req = await fixture(t);
    const { cwd } = req;
    const git = (...args) =>
      NodeChildProcess.execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
    git("init", "-q", "-b", "main");
    git("config", "user.name", "Demo Reviewer");
    git("config", "user.email", "demo@example.invalid");
    git("commit", "-qm", "base", "--allow-empty");
    git("switch", "-qc", req.branch);
    await NodeFSP.writeFile(NodePath.join(cwd, "cart.js"), "export const total = 42;\n");
    git("add", "cart.js");
    git("commit", "-qm", "remember cart total");
    req.commit = git("rev-parse", "HEAD");
    await NodeFSP.writeFile(NodePath.join(cwd, "cart.js"), "uncommitted change\n");
    const evidence = ".dev-governance/reviews/DEMO-1.md";
    const path = NodePath.join(cwd, evidence);
    const plan = ".dev-project-ops/plans/DEMO-1.md";
    const planPath = NodePath.join(cwd, plan);
    await NodeFSP.mkdir(NodePath.dirname(planPath), { recursive: true });
    await NodeFSP.writeFile(planPath, "Keep the cart total.");
    await NodeFSP.appendFile(
      NodePath.join(cwd, ".dev-governance/gates/DEMO-1.yaml"),
      `    G2:
        passed_at: 2026-03-01T11:30:00Z
        evidence: ${plan}
    G3:
        passed_at: 2026-03-01T11:40:00Z
        commit: ${req.commit.slice(0, 7)}
        checks:
            lint: ok
            test: ok
`,
    );
    await NodeFSP.writeFile(
      NodePath.join(cwd, "strivion"),
      `#!/bin/sh
test -z "$T3_MODEL_TOKEN" && test -s "${evidence}" || exit 1
echo "$*" >> calls
echo '{"ok":true}'
`,
      { mode: 0o755 },
    );
    NodeProcess.env.T3_MODEL_URL = "http://127.0.0.1/internal/model/complete";
    NodeProcess.env.T3_MODEL_TOKEN = "test-only";
    const review = {
      summary: "The cart total is now constant.",
      risk: "Standard fits this change.",
      tests: "G3 recorded passing checks.",
      majors: ["The total never changes."],
      notes: [],
    };
    const model = t.mock.method(globalThis, "fetch", async (url, init) => {
      NodeAssert.equal(url, NodeProcess.env.T3_MODEL_URL);
      const { projectId, prompt } = JSON.parse(init.body);
      NodeAssert.equal(projectId, req.projectId);
      NodeAssert.match(prompt, /export const total = 42/);
      NodeAssert.match(prompt, /Keep the cart total/);
      NodeAssert.match(prompt, /lint: ok/);
      NodeAssert.doesNotMatch(prompt, /uncommitted change/);
      return Response.json({ text: JSON.stringify(review), model: "fixture" });
    });
    const preview = async () =>
      (await handle({ ...req, event: "action", action: "g4-review" })).result;
    const input = (draft) => ({
      ...req,
      event: "prepare",
      action: "gate-approve",
      args: { gate: "G4", by: "Demo Reviewer", evidence, reviewId: draft.reviewId },
    });
    const stale = await handle({
      ...req,
      commit: "a".repeat(40),
      event: "action",
      action: "g4-review",
    });
    NodeAssert.ok(stale.result.error);
    const blocked = await preview();
    NodeAssert.equal(blocked.blocked, true, blocked.error);
    NodeAssert.match(blocked.report, /The total never changes/);
    NodeAssert.ok((await handle(input(blocked))).result.error);
    review.majors = [];
    const draft = await preview();
    NodeAssert.equal(draft.blocked, false, draft.error);
    NodeAssert.match(draft.report, /The cart total is now constant/);
    NodeAssert.match(draft.report, new RegExp(req.commit));
    const prepared = await handle(input(draft));
    NodeAssert.match(prepared.confirmation, /gate pass G4 DEMO-1/);
    NodeAssert.deepEqual(await handle(input(draft)), prepared);
    NodeAssert.ok((await handle({ ...input(draft), event: "action" })).result.error);
    const confirm = () =>
      handle({ ...input(draft), event: "action", fingerprint: prepared.fingerprint });
    await NodeAssert.rejects(NodeFSP.stat(path), { code: "ENOENT" });
    await NodeFSP.appendFile(planPath, "Changed");
    NodeAssert.ok((await confirm()).result.error);
    await NodeFSP.writeFile(planPath, "Keep the cart total.");
    const dir = NodePath.dirname(path);
    await NodeFSP.symlink(NodePath.join(cwd, "home"), dir);
    NodeAssert.ok((await confirm()).result.error);
    await NodeAssert.rejects(NodeFSP.stat(NodePath.join(cwd, "home/DEMO-1.md")), {
      code: "ENOENT",
    });
    await NodeFSP.unlink(dir);
    await NodeFSP.mkdir(dir);
    await NodeFSP.writeFile(path, "Other review");
    NodeAssert.ok((await confirm()).result.error);
    NodeAssert.equal(await NodeFSP.readFile(path, "utf8"), "Other review");
    await NodeFSP.rm(dir, { recursive: true });
    const result = await confirm();
    NodeAssert.equal(result.result.ok, true, result.result.error);
    NodeAssert.equal(await NodeFSP.readFile(path, "utf8"), draft.report);
    const existing = await preview();
    NodeAssert.equal(existing.report, draft.report);
    NodeAssert.equal(existing.existing, true);
    NodeAssert.match((await handle(input(existing))).confirmation, /gate pass G4/);
    NodeAssert.equal(model.mock.callCount(), 2);
    await NodeFSP.writeFile(path, draft.report.replace(req.commit, "b".repeat(40)));
    NodeAssert.ok((await handle(input(existing))).result.error);
    const revised = await preview();
    NodeAssert.equal(
      revised.evidence,
      ".dev-governance/reviews/DEMO-1-" + req.commit.slice(0, 12) + ".md",
    );
    NodeAssert.equal(revised.existing, false);
    NodeAssert.equal(
      await NodeFSP.readFile(NodePath.join(cwd, "calls"), "utf8"),
      "--json gate pass G4 DEMO-1 --by Demo Reviewer --evidence " + evidence + "\n",
    );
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
    const plan = await run("ask-agent", {
      key: "DEMO-1",
      branch: req.branch,
      commit: req.commit,
      gate: "G2",
      plan: true,
    });
    NodeAssert.match(plan.result.agentPrompt, /gate-request/);
    const evidence = ".dev-project-ops/plans/DEMO-1.md";
    const path = NodePath.join(req.cwd, evidence);
    await NodeFSP.mkdir(NodePath.dirname(path), { recursive: true });
    await NodeFSP.writeFile(path, "# Plan\n\nExample change.\n");
    const confirm = async (action, args) => {
      const input = { ...req, action, args };
      const prepared = await handle({ ...input, event: "prepare" });
      return handle({ ...input, event: "action", fingerprint: prepared.fingerprint });
    };
    const approval = { gate: "G2", by: "Demo", evidence };
    const passed = await confirm("gate-approve", approval);
    NodeAssert.equal(passed.steps?.[1].state, "done", passed.result.error);
    const corrected = await confirm("gate-edit", {
      ...approval,
      by: "Ada Demo",
      reason: "Correct name",
    });
    NodeAssert.equal(corrected.steps?.[2].state, "active", corrected.result.error);
    NodeAssert.equal(corrected.storage.chat.approvalName, "Ada Demo");
    req.storage.chat = corrected.storage.chat;
    const g3 = await handle({
      ...req,
      event: "prepare",
      action: "gate-request",
      args: { gate: "G3" },
    });
    NodeAssert.match(g3.confirmation, /gate pass G3 DEMO-1 --by "Ada Demo"/);
    NodeAssert.equal((await run("details")).result.gates[1].by, "Ada Demo");
    const updated = await NodeFSP.readFile(
      NodePath.join(req.cwd, ".dev-governance/gates/DEMO-1.yaml"),
      "utf8",
    );
    NodeAssert.match(updated, /history:[\s\S]*reason: Correct name[\s\S]*by: Demo/);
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

NodeTest.test("reports a gate run only for the strivion process of the linked story", async (t) => {
  const ps = (...lines) => lines.join("\n");
  for (const line of [
    "strivion gate pass G3 LDS-44",
    "/Users/alex/.local/bin/strivion --json gate pass G3 LDS-44",
    'strivion gate pass G2 LDS-44 --by "Alex" --evidence plan.md',
  ])
    NodeAssert.equal(gateRunning(ps("/sbin/launchd", line), "LDS-44"), true, line);
  for (const line of [
    "/bin/zsh -c strivion gate pass G3 LDS-44",
    "zsh -c strivion gate pass G3 LDS-44",
    "ps -A -ww -o args=",
    "strivion gate pass G3 LDS-4",
    "strivion gate status LDS-44",
    "strivion gate pass G5 LDS-44",
    "/opt/strivion-tools/bin/check gate pass G3 LDS-44",
  ])
    NodeAssert.equal(gateRunning(ps(line), "LDS-44"), false, line);
  NodeAssert.equal(gateRunning("strivion gate pass G3 LDS-44", "LDS-4"), false);

  if (NodeProcess.platform === "win32") return;
  const req = await fixture(t);
  NodeProcess.env.PATH = req.cwd + NodePath.delimiter + "/bin:/usr/bin";
  const gate = NodeChildProcess.spawn(
    NodeProcess.execPath,
    ["--eval=setTimeout(()=>{},60e3)", "gate", "pass", "G3", "DEMO-1"],
    { argv0: "strivion", stdio: "ignore" },
  );
  t.after(() => gate.kill("SIGKILL"));
  await new Promise((resolve) => gate.once("spawn", resolve));
  NodeAssert.equal((await handle({ ...req, event: "refresh", capabilities: ["busy"] })).busy, true);
  NodeAssert.equal("busy" in (await handle({ ...req, event: "refresh" })), false);
  NodeAssert.equal(
    "busy" in
      (await handle({
        ...req,
        event: "refresh",
        capabilities: ["busy"],
        branch: "feature/DEMO-2",
      })),
    false,
  );
});
