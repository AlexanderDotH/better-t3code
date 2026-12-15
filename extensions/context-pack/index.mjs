import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";

const MAX_CONTEXT = 2800;
// The host drops context after 1.5 s and kills the process after 2 s. Events of one chat run in
// sequence, so an event and the context call behind it must fit into that time together.
const CONTEXT_DEADLINE = 800;
const EVENT_DEADLINE = 250;
const GIT_TIMEOUT = 700;
const CACHE_TIME = 60_000;
const JIRA_INTERVAL = 5 * 60_000;
const JIRA_TIMEOUT = 8000;
const STAMP_REFRESH = 60 * 60_000;
const MAX_ISSUES = 8;
const REPEAT_AFTER = 10;
const MAX_THREADS = 500;
const LOOKUP_HINT =
  "Full entry of each mapped repository: t3_extension, name better-t3-context-pack, action lookup, args {project}.";

const exec = NodeUtil.promisify(NodeChildProcess.execFile);

function clean(value, limit) {
  if (typeof value !== "string") return "";
  const line = value
    .replace(/\p{Cf}+/gu, "")
    .replace(/[\p{Cc}\s]+/gu, " ")
    .trim();
  return line.length > limit
    ? line.slice(0, limit - 1).replace(/[\ud800-\udbff]$/, "") + "…"
    : line;
}

function projectKey(value) {
  return typeof value === "string" && /^[A-Z][A-Z0-9_]{1,19}$/.test(value.trim())
    ? value.trim()
    : "";
}

function expand(path, base = NodeOS.homedir()) {
  if (typeof path !== "string" || !path.trim()) return "";
  const home = path.trim().replace(/^~(?=$|[\\/])/, () => NodeOS.homedir());
  return NodePath.resolve(base, home);
}

function inside(parent, path) {
  const rest = NodePath.relative(parent, path);
  return rest !== ".." && !rest.startsWith(".." + NodePath.sep) && !NodePath.isAbsolute(rest);
}

const exists = (path) =>
  NodeFSP.access(path).then(
    () => true,
    () => false,
  );

async function resolved(path) {
  const real = await NodeFSP.realpath(path).catch(() => "");
  return { path: real || path, found: !!real };
}

async function readText(path) {
  const file = await NodeFSP.open(path, "r");
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > 512_000) throw new Error("Not a readable text file.");
    return await file.readFile("utf8");
  } finally {
    await file.close();
  }
}

/** Resolves to undefined when the work fails or takes longer. The work itself continues. */
function within(work, ms) {
  let timer;
  const late = new Promise((resolve) => {
    timer = setTimeout(resolve, ms);
  });
  return Promise.race([work.catch(() => undefined), late]).finally(() => clearTimeout(timer));
}

function memo(now, load) {
  const entries = new Map();
  return (key) => {
    const hit = entries.get(key);
    if (hit && now() - hit.at < CACHE_TIME) return hit.value;
    const value = load(key);
    entries.delete(key);
    entries.set(key, { at: now(), value });
    if (entries.size > 200) entries.delete(entries.keys().next().value);
    value.catch(() => {
      if (entries.get(key)?.value === value) entries.delete(key);
    });
    return value;
  };
}

async function git(cwd, ...args) {
  try {
    const { stdout } = await exec("git", args, { cwd, timeout: GIT_TIMEOUT, windowsHide: true });
    return stdout.trim();
  } catch (error) {
    if (error.killed) throw new Error("Git did not answer in time.", { cause: error });
    return "";
  }
}

/** A worktree has its own root. `main` is the same folder in the repository it belongs to. */
async function locate(path) {
  const cwd = await NodeFSP.realpath(path).catch(() => NodePath.resolve(path));
  const [root, common] = (await git(cwd, "rev-parse", "--show-toplevel", "--git-common-dir")).split(
    /\r?\n/,
  );
  if (!root || !common) return { cwd };
  const top = NodePath.resolve(root);
  const dir = NodePath.resolve(cwd, common);
  const repo =
    NodePath.basename(dir) === ".git"
      ? await NodeFSP.realpath(NodePath.dirname(dir)).catch(() => NodePath.dirname(dir))
      : top;
  return { cwd, top, repo, main: NodePath.join(repo, NodePath.relative(top, cwd)) };
}

function remoteName(url) {
  if (/^[a-z][a-z\d+.-]*:\/\//i.test(url)) {
    try {
      const { protocol, host, pathname } = new URL(url);
      // An unescaped "/" in a password moves the rest of it into the path.
      return pathname.includes("@") ? "" : protocol + "//" + host + pathname;
    } catch {
      return "";
    }
  }
  return /^[./~]/.test(url) ? url : url.slice(url.lastIndexOf("@") + 1);
}

function bindingProject(text) {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((line) => line.startsWith("jira:"));
  if (start < 0) return "";
  const end = lines.findIndex((line, i) => i > start && /^\S/.test(line));
  const block = lines.slice(start, end < 0 ? undefined : end).join("\n");
  return projectKey(block.match(/[\s{,]project:[ \t]*["']?(\w+)/)?.[1]);
}

/** What a checkout says about itself, without the map. */
async function inspect(root) {
  const documents = ["README.md", "AGENTS.md", "CLAUDE.md", "docs"];
  const [remote, binding, ...found] = await Promise.all([
    git(root, "config", "--get", "remote.origin.url"),
    readText(NodePath.join(root, ".dev-governance", "binding.md")).catch(() => ""),
    ...documents.map((name) => exists(NodePath.join(root, name))),
  ]);
  return {
    remote: clean(remoteName(remote), 200),
    jira: bindingProject(binding),
    documents: documents.filter((_, i) => found[i]),
  };
}

async function readEntry(raw) {
  const wanted = expand(raw?.path);
  if (!wanted) return null;
  const { path, found } = await resolved(wanted);
  const list = (value) => (Array.isArray(value) ? value : []);
  const [knowledge, related] = await Promise.all([
    Promise.all(
      list(raw.knowledge).map(async (item) => {
        const given = expand(item?.path);
        if (!given) return null;
        const folder = await resolved(given);
        const start = expand(item.start, folder.path);
        return {
          path: folder.path,
          start,
          has: clean(item.has, 240),
          found: folder.found && (!start || (await exists(start))),
        };
      }),
    ),
    Promise.all(
      list(raw.related)
        .map((item) => expand(item))
        .filter(Boolean)
        .map(resolved),
    ),
  ]);
  return {
    name: NodePath.basename(path),
    path,
    found,
    about: clean(raw.about, 200),
    jira: projectKey(raw.jira),
    knowledge: knowledge.filter(Boolean),
    related,
  };
}

async function readMap(file) {
  const empty = { entries: [], sources: [], jiraEnv: "" };
  const name = file.startsWith(NodeOS.homedir() + NodePath.sep)
    ? "~" + file.slice(NodeOS.homedir().length)
    : file;
  let data;
  try {
    data = JSON.parse(await readText(file));
  } catch (error) {
    // A JSON error message quotes the file, so only the kind of failure is reported.
    const reason =
      error.code === "ENOENT" ? "not found" : error instanceof SyntaxError ? "invalid JSON" : "";
    return { ...empty, notice: `Project map ${name}: ${reason || "not readable"}` };
  }
  if (!Array.isArray(data?.projects))
    return { ...empty, notice: `Project map ${name}: no projects list` };
  const entries = await Promise.all(data.projects.map(readEntry));
  const skipped = entries.filter((entry) => !entry).length;
  return {
    entries: entries.filter(Boolean),
    sources: (Array.isArray(data.sources) ? data.sources : [])
      .map((source) => clean(source, 200))
      .filter(Boolean)
      .slice(0, 8),
    jiraEnv: expand(data.jiraEnv),
    notice: skipped ? `Project map ${name}: ${skipped} without a path` : "",
  };
}

function mapReader(file, now) {
  let cached;
  return async () => {
    const stat = await NodeFSP.stat(file).catch(() => null);
    const version = stat ? `${stat.mtimeMs}:${stat.size}` : "";
    if (cached?.version !== version || now() - cached.at >= CACHE_TIME)
      cached = { version, at: now(), value: readMap(file) };
    return cached.value;
  };
}

function matchEntry(entries, { cwd, top, main, repo }) {
  const closest = (path, root) =>
    entries
      .filter((entry) => inside(entry.path, path) && (!root || inside(root, entry.path)))
      .sort((a, b) => b.path.length - a.path.length)[0];
  // A checkout or its main repository wins over a mapped folder that merely contains it.
  return (top && (closest(cwd, top) ?? closest(main, repo))) || closest(cwd);
}

function describeRelated(entry, entries) {
  return (entry?.related ?? []).map((item) => ({
    ...item,
    about: entries.find(({ path }) => path === item.path)?.about ?? "",
  }));
}

class JiraFailure extends Error {}

function readCredentials(text) {
  const values = {};
  const line = /^[ \t]*(?:export[ \t]+)?(JIRA_BASE_URL|JIRA_EMAIL|JIRA_API_TOKEN)[ \t]*=(.*)$/gm;
  for (const [, name, raw] of text.matchAll(line)) {
    const value = raw.trim();
    values[name] = value.match(/^(["'])(.*)\1/)?.[2] ?? value.replace(/\s+#.*$/, "");
  }
  return values;
}

function readIssue(raw) {
  const key = clean(raw?.key, 40);
  return /^[A-Z][A-Z0-9_]*-\d+$/.test(key)
    ? { key, title: clean(raw.title, 80), status: clean(raw.status, 40) }
    : null;
}

async function queryJira(fetch, key, envFile, onRequest) {
  if (!envFile) throw new JiraFailure("no credentials file configured");
  const env = readCredentials(
    await readText(envFile).catch(() => {
      throw new JiraFailure("credentials file not readable");
    }),
  );
  if (!env.JIRA_BASE_URL || !env.JIRA_EMAIL || !env.JIRA_API_TOKEN)
    throw new JiraFailure("credentials incomplete");
  const base = URL.canParse(env.JIRA_BASE_URL) ? new URL(env.JIRA_BASE_URL) : null;
  if (base?.protocol !== "https:" || base.username || base.password)
    throw new JiraFailure("JIRA_BASE_URL must be a plain https address");
  const url = new URL(base.pathname.replace(/\/*$/, "/rest/api/3/search/jql"), base.origin);
  url.search = new URLSearchParams({
    jql: `project = "${key}" AND assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC`,
    fields: "summary,status",
    maxResults: String(MAX_ISSUES),
  }).toString();
  onRequest();
  const signal = AbortSignal.timeout(JIRA_TIMEOUT);
  const unreachable = () => {
    throw new JiraFailure(signal.aborted ? "no answer in time" : "not reachable");
  };
  const response = await fetch(url.href, {
    headers: {
      accept: "application/json",
      authorization:
        "Basic " + Buffer.from(`${env.JIRA_EMAIL}:${env.JIRA_API_TOKEN}`).toString("base64"),
    },
    redirect: "error",
    signal,
  }).catch(unreachable);
  if (!response.ok) {
    void response.body?.cancel().catch(() => undefined);
    throw new JiraFailure("HTTP " + Number(response.status));
  }
  const body = await response.text().catch(unreachable);
  let data;
  try {
    data = JSON.parse(body);
  } catch {
    throw new JiraFailure("unexpected reply");
  }
  if (!Array.isArray(data?.issues)) throw new JiraFailure("unexpected reply");
  return {
    issues: data.issues
      .slice(0, MAX_ISSUES)
      .map(({ key: id, fields }) =>
        readIssue({ key: id, title: fields?.summary, status: fields?.status?.name }),
      )
      .filter(Boolean),
    more: data.isLast === false || !!data.nextPageToken,
  };
}

const issueFacts = ({ issues, more }) =>
  JSON.stringify([
    more,
    issues
      .map(({ key, title, status }) => [key, title, status])
      .sort((a, b) => (a[0] < b[0] ? -1 : 1)),
  ]);

function readStored(raw) {
  const key = projectKey(raw?.key);
  if (!key || !Number.isFinite(raw.at) || raw.at <= 0 || !Array.isArray(raw.issues)) return null;
  const issues = raw.issues.slice(0, MAX_ISSUES).map(readIssue).filter(Boolean);
  return { key, at: raw.at, more: raw.more === true, issues };
}

function jiraCache(fetch, now) {
  const states = new Map();
  const get = (key) => {
    if (!states.has(key)) states.set(key, { at: 0, tried: 0, issues: [], more: false, error: "" });
    return states.get(key);
  };
  return {
    get,
    seed(stored) {
      if (!stored) return;
      const { key, ...data } = stored;
      const state = get(key);
      if (!state.at) Object.assign(state, data);
    },
    refresh(key, envFile) {
      const state = get(key);
      const age = now() - Math.max(state.tried, state.at);
      if (state.pending || (age >= 0 && age < JIRA_INTERVAL)) return state.pending;
      state.pending = queryJira(fetch, key, envFile, () => {
        state.tried = now();
      })
        .then(
          (data) => Object.assign(state, data, { at: now(), error: "" }),
          (error) => {
            state.error = error instanceof JiraFailure ? error.message : "query failed";
          },
        )
        .finally(() => {
          state.pending = undefined;
        });
      return state.pending;
    },
  };
}

function localTime(at) {
  const date = new Date(at);
  return new Date(at - date.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 16)
    .replace("T", " ");
}

function count(n, word) {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

/** Whole lines only. The last line says when something is missing. */
function fit(lines, limit) {
  const text = lines.join("\n");
  if (text.length <= limit) return text;
  const note = "(shortened)";
  let result = "";
  for (const line of lines) {
    if (result.length + line.length + 1 + note.length > limit) break;
    result += line + "\n";
  }
  return result + note;
}

const missing = (item) => (item.found ? "" : " (path not found)");

function issueLines(view, state) {
  if (!view.jira) return [];
  const title = "Open Jira issues assigned to the user";
  const lines = [`Jira project: ${view.jira}`];
  if (!state.at) return [...lines, `${title}: not loaded`];
  const asOf = `as of ${localTime(state.at)}`;
  if (!state.issues.length) return [...lines, `${title}: none (${asOf})`];
  return [
    ...lines,
    `${title} (${state.more ? `the ${state.issues.length} updated last, ` : ""}${asOf}):`,
    ...state.issues.map(({ key, title, status }) => `- ${key} [${status}] ${title}`),
  ];
}

function repositoryText(view, state) {
  const { entry } = view;
  const lines = [
    `Repository: ${view.name} (${view.path})`,
    ...(view.worktree ? [`This chat works in a Git worktree of it: ${view.worktree}`] : []),
  ];
  if (entry) {
    if (entry.about) lines.push(`Purpose: ${entry.about}`);
    if (entry.knowledge.length)
      lines.push(
        "Knowledge about it:",
        ...entry.knowledge.map((item) => {
          const start = item.start && ` (start: ${NodePath.relative(item.path, item.start)})`;
          return `- ${item.path}${start}${missing(item)}${item.has && `: ${item.has}`}`;
        }),
      );
    if (view.related.length)
      lines.push(
        "Related repositories:",
        ...view.related.map(
          (item) => `- ${item.path}${missing(item)}${item.about && `: ${item.about}`}`,
        ),
      );
  } else {
    lines.push("Not in the project map. Read from the checkout:");
    if (view.remote) lines.push(`Git remote: ${view.remote}`);
    if (view.documents.length) lines.push(`Documentation: ${view.documents.join(", ")}`);
  }
  lines.push(...issueLines(view, state));
  if (view.sources.length)
    lines.push("Further sources:", ...view.sources.map((source) => `- ${source}`));
  if (view.mapped) lines.push(LOOKUP_HINT);
  return fit(lines, MAX_CONTEXT);
}

function directoryText({ path, entries, sources }) {
  const common = entries
    .map((entry) => NodePath.dirname(entry.path))
    .reduce((a, b) => {
      let parent = a;
      while (!inside(parent, b)) parent = NodePath.dirname(parent);
      return parent;
    });
  const head = [
    `Folder: ${path}`,
    `Repositories in ${common}, as name [Jira project]: purpose (knowledge in):`,
  ];
  const tail = [
    ...(sources.length ? ["Further sources:", ...sources.map((source) => `- ${source}`)] : []),
    LOOKUP_HINT,
  ];
  const room = MAX_CONTEXT - head.join("\n").length - tail.join("\n").length - 2;
  const rows = (width) =>
    entries.map((entry) => {
      const about = width ? clean(entry.about, width) : "";
      const from = [
        ...new Set(
          entry.knowledge
            .filter((item) => !inside(entry.path, item.path))
            .map((item) => NodePath.basename(item.path)),
        ),
      ];
      return [
        `- ${NodePath.relative(common, entry.path)}${entry.jira && ` [${entry.jira}]`}:`,
        about,
        from.length && `(${from.slice(0, 5).join(", ")})`,
        missing(entry).trim(),
      ]
        .filter(Boolean)
        .join(" ");
    });
  const widths = [200, 120, 90, 75, 60, 50, 40, 30, 20, 0];
  const width = widths.find((n) => rows(n).join("\n").length <= room) ?? 0;
  return fit([...head, fit(rows(width), Math.max(room, 0)), ...tail], MAX_CONTEXT);
}

function status(view, state, now) {
  const { entry } = view;
  const parts = [view.notice, view.name];
  if (view.entries) parts.push(`${view.entries.length} repositories`);
  else if (entry) {
    const lost = [entry, ...entry.knowledge].filter((item) => !item.found).length;
    parts.push(count(entry.knowledge.length, "knowledge source"));
    if (lost) parts.push(count(lost, "path") + " not found");
  } else parts.push("not in the project map");
  if (view.jira) {
    if (state.at) {
      const [day, time] = localTime(state.at).split(" ");
      parts.push(count(state.issues.length, "issue").replace(" ", state.more ? "+ " : " "));
      parts.push(`Jira ${localTime(now).startsWith(day) ? "" : day + " "}${time}`);
    }
    if (state.error) parts.push(`Jira: ${state.error}`);
    else if (!state.at) parts.push("Jira loading");
  }
  return { title: "Context Pack", detail: parts.filter(Boolean).join(" · ") };
}

/**
 * `mapFile`, `fetch` and `now` are replaced by tests.
 * @returns {import("@better-t3/extension-sdk").ExtensionHandler}
 */
export function createHandler({
  mapFile = NodePath.join(NodeOS.homedir(), ".t3", "context", "projects.json"),
  fetch = (url, init) => globalThis.fetch(url, init),
  now = Date.now,
} = {}) {
  const map = mapReader(mapFile, now);
  const location = memo(now, locate);
  const checkout = memo(now, inspect);
  const jira = jiraCache(fetch, now);
  const sent = new Map();

  async function describe(cwd) {
    const [{ entries, sources, jiraEnv, notice }, place] = await Promise.all([
      map(),
      location(cwd),
    ]);
    const common = { sources, jiraEnv, notice, mapped: entries.length > 0 };
    const entry = matchEntry(entries, place);
    if (!entry) {
      const contained = entries.filter(({ path }) => inside(place.cwd, path));
      if (contained.length)
        return {
          ...common,
          name: NodePath.basename(place.cwd) || place.cwd,
          path: place.cwd,
          entries: contained,
        };
    }
    const path = entry?.path ?? place.repo ?? place.cwd;
    const facts = entry?.jira ? null : await checkout(place.top ?? path);
    return {
      ...common,
      ...facts,
      entry,
      path,
      name: NodePath.basename(path) || path,
      jira: entry?.jira || facts.jira,
      worktree: place.top && place.top !== place.repo ? place.top : "",
      related: describeRelated(entry, entries),
    };
  }

  function deliver(threadId, view) {
    const state = view.jira ? jira.get(view.jira) : undefined;
    const { notice: _notice, jiraEnv: _jiraEnv, ...facts } = view;
    const signature = NodeCrypto.createHash("sha256")
      .update(JSON.stringify([facts, state?.at ? issueFacts(state) : ""]))
      .digest("hex");
    const last = sent.get(threadId);
    const due = last?.signature !== signature || last.quiet >= REPEAT_AFTER;
    // A chat that was used recently moves to the end, so the oldest one is dropped first.
    sent.delete(threadId);
    sent.set(threadId, { signature, quiet: due ? 0 : last.quiet + 1 });
    if (sent.size > MAX_THREADS) sent.delete(sent.keys().next().value);
    if (!due) return {};
    return { context: view.entries ? directoryText(view) : repositoryText(view, state) };
  }

  function present(view, stored) {
    const state = view.jira ? jira.get(view.jira) : undefined;
    const shown = status(view, state, now());
    if (!state?.at) return shown;
    const { at, more, issues } = state;
    const saved =
      stored?.key === view.jira &&
      at - stored.at < STAMP_REFRESH &&
      issueFacts(stored) === issueFacts(state);
    return saved
      ? shown
      : { ...shown, storage: { project: { jira: { key: view.jira, at, more, issues } } } };
  }

  async function find(entries, query) {
    if (/^(?:[~/\\]|[a-z]:[\\/])/i.test(query)) {
      const entry = matchEntry(entries, await location(expand(query)));
      return entry ? [entry] : [];
    }
    const wanted = query.toLowerCase();
    const exact = entries.filter(
      ({ name, jira: key }) => name.toLowerCase() === wanted || key.toLowerCase() === wanted,
    );
    return exact.length ? exact : entries.filter(({ name }) => name.toLowerCase().includes(wanted));
  }

  async function lookup(args) {
    const { entries, sources, jiraEnv, notice } = await map();
    const query = clean(args?.project, 500);
    const note = notice ? { notice } : {};
    if (!query)
      return {
        ...note,
        projects: entries.map(({ name, path, about, jira: key }) => ({
          name,
          path,
          ...(about ? { about } : {}),
          ...(key ? { jira: key } : {}),
        })),
        sources,
      };
    const found = await find(entries, query);
    if (!found.length)
      return {
        ...note,
        message: `No mapped repository matches "${clean(query, 100)}".`,
        names: entries.map(({ name }) => name),
      };
    const projects = await Promise.all(
      found.map(async (entry) => {
        const key = entry.jira || (await checkout(entry.path).catch(() => null))?.jira;
        const result = {
          name: entry.name,
          path: entry.path,
          ...(entry.found ? {} : { found: false }),
          about: entry.about,
          knowledge: entry.knowledge,
          related: describeRelated(entry, entries),
        };
        if (!key) return result;
        await jira.refresh(key, jiraEnv);
        const { at, more, issues, error } = jira.get(key);
        return {
          ...result,
          jira: {
            project: key,
            ...(at ? { asOf: localTime(at), openIssuesOfUser: issues, more } : {}),
            ...(error ? { error } : {}),
          },
        };
      }),
    );
    return { ...note, projects, sources };
  }

  return async function handle(req) {
    const { event } = req;
    // Switching chats closes them too. What was sent stays known until newer chats replace it.
    if (event === "close") return {};
    const stored = readStored(req.storage?.project?.jira);
    jira.seed(stored);
    if (event === "context") {
      const view = await within(describe(req.cwd), CONTEXT_DEADLINE);
      return view ? deliver(req.threadId, view) : {};
    }
    if (event === "action" || event === "prepare") {
      if (req.action !== "lookup") return { result: { error: "Unknown action." } };
      const result = await lookup(req.args);
      const view = await within(describe(req.cwd), EVENT_DEADLINE);
      return { ...(view ? present(view, stored) : {}), result };
    }
    const work = describe(req.cwd).then((view) => {
      if (view.jira) void jira.refresh(view.jira, view.jiraEnv);
      return view;
    });
    const view = await within(work, EVENT_DEADLINE);
    return view ? present(view, stored) : {};
  };
}

export default createHandler();
