// @effect-diagnostics nodeBuiltinImport:off globalTimers:off -- Native package storage and the Node extension runner share a lifecycle outside the RPC fiber.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import type { ExtensionRequest } from "@better-t3/extension-sdk";
import {
  type ExtensionPackage,
  type ExtensionProgress,
  type ExtensionStatus,
  type ExtensionsCommand,
  type ExtensionsResult,
  type ExtensionsSnapshot,
  type GitExtensionSourceInput,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import type { ExtensionModelGateway } from "./ModelGateway.ts";
import { ExtensionPackages } from "./Packages.ts";
import { ExtensionRuntime } from "./Runtime.ts";

const record = Schema.Record(Schema.String, Schema.Unknown);
const State = Schema.Struct({
  source: Schema.optionalKey(Schema.String),
  name: Schema.String,
  digest: Schema.String,
  threads: Schema.Array(ThreadId),
  projects: Schema.optionalKey(Schema.Array(ProjectId)),
  chat: Schema.Record(Schema.String, record),
  project: Schema.Record(Schema.String, record),
  global: record,
});
type State = typeof State.Type;
const decode = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Array(State)));
const fresh = (name: string): State => ({
  name,
  digest: "",
  threads: [],
  chat: {},
  project: {},
  global: {},
});
type Scope = Pick<ExtensionRequest, "cwd" | "branch" | "commit" | "issues" | "projectId">;
type Live = Partial<
  Pick<ExtensionStatus, "title" | "steps" | "detail" | "html" | "progress" | "busy" | "error">
>;
interface Proposal {
  token: string;
  action: string;
  args: Record<string, unknown>;
  confirmation: string;
  fingerprint: string;
  signature: string;
  expires: number;
  /** Settles with the person's decision, so a waiting agent gets the result in the same turn. */
  decision: PromiseWithResolvers<ExtensionsResult>;
}
/** Below the five minutes after which Node's fetch, used by several providers, drops a silent call. */
const AGENT_WAIT_MS = 4 * 60_000;
const digest = (data: unknown) =>
  NodeCrypto.createHash("sha256").update(JSON.stringify(data)).digest("hex");
const keyOf = (pkg: string, thread: ThreadId) => JSON.stringify([pkg, thread]);
const safeSegment = (value: string) => {
  if (/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(value)) return value;
  const cleaned = value
    .replace(/[^A-Za-z0-9._-]+/g, "_")
    .replace(/^[._-]+/, "_")
    .slice(0, 48);
  const hash = NodeCrypto.createHash("sha256").update(value).digest("hex").slice(0, 12);
  return `${cleaned || "item"}-${hash}`;
};
const capabilities = ["busy"] as const;
const errorMessage = (e: unknown) =>
  e instanceof Error ? e.message.slice(0, 2048) : "Extension failed.";
const requireName = (input: ExtensionsCommand) => {
  if (!input.name) throw new Error("Select an extension.");
  return input.name;
};

export class ExtensionHost {
  private readonly runtime = new ExtensionRuntime();
  private readonly packages: ExtensionPackages;
  private readonly entries = new Map<string, string>();
  private readonly states = new Map<string, State>();
  private readonly live = new Map<string, Live>();
  /** Chats whose latest extension reply said `busy`, independent of host-run operations. */
  private readonly reported = new Set<string>();
  private readonly proposals = new Map<string, Proposal>();
  private readonly revisions = new Map<string, string>();
  private readonly listeners = new Set<(id?: ThreadId) => void>();
  private readonly watches = new Map<
    ThreadId,
    { count: number; timer: ReturnType<typeof setInterval> }
  >();
  private readonly now: () => number;
  private readonly resolveScope: (id: ThreadId) => Promise<Scope>;
  private readonly resolveProject: (id: ThreadId) => Promise<ProjectId | undefined>;
  /** Every chat seen since startup. Chats can change project, so public entries look it up again. */
  private readonly chatProjects = new Map<ThreadId, ProjectId | undefined>();
  private readonly stateFile: string;
  private readonly dataRoot: string;
  private readonly gateway: ExtensionModelGateway["Service"] | undefined;
  private readonly modelTokens = new Map<string, { token: string; digest: string }>();
  private pending = Promise.resolve();
  private initialized: Promise<void> | undefined;
  private closed = false;
  private readonly operations = new Map<string, { done: Promise<void>; explicit: boolean }>();
  constructor(
    root: string,
    resolveScope: (id: ThreadId) => Promise<Scope>,
    resolveProject: (id: ThreadId) => Promise<ProjectId | undefined>,
    now: () => number,
    options: {
      readonly gateway?: ExtensionModelGateway["Service"] | undefined;
      readonly dataRoot?: string | undefined;
    } = {},
  ) {
    this.now = now;
    this.dataRoot = options.dataRoot ?? NodePath.join(root, "data");
    this.gateway = options.gateway;
    this.packages = new ExtensionPackages(root, {
      now,
      notify: () => this.notify(),
      trusted: (item) => this.states.get(item.name)?.digest === item.digest,
    });
    this.stateFile = NodePath.join(root, "extensions.json");
    this.resolveScope = resolveScope;
    this.resolveProject = resolveProject;
  }
  private async load() {
    const raw = await NodeFSP.readFile(this.stateFile, "utf8").catch(
      (err: NodeJS.ErrnoException) => {
        if (err.code === "ENOENT") return "[]";
        throw new Error("Cannot read extension preferences.");
      },
    );
    const items = decode(raw);
    for (const item of items) this.states.set(item.name, item);
    for (const item of items) {
      // Without this field the file predates project activation, when a switch covered one chat.
      if (item.projects || !item.threads.length) continue;
      const located = await Promise.all(item.threads.map((id) => this.locate(id)));
      await this.save({
        ...item,
        threads: item.threads.filter((_, i) => !located[i]),
        projects: [...new Set(located.filter((id) => id !== undefined))],
      });
    }
  }
  private ready() {
    if (this.closed) throw new Error("Extension host is closed.");
    return (this.initialized ??= this.load());
  }
  private notify(thread?: ThreadId) {
    for (const listener of this.listeners) listener(thread);
  }
  private serial<T>(work: () => Promise<T>) {
    const next = this.pending.then(work);
    this.pending = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }
  private async save(next: State) {
    const states = new Map(this.states);
    states.set(next.name, next);
    const tmp = this.stateFile + "." + NodeCrypto.randomUUID();
    await NodeFSP.writeFile(tmp, JSON.stringify([...states.values()]), {
      mode: 0o600,
      flag: "wx",
      flush: true,
    });
    await NodeFSP.rename(tmp, this.stateFile);
    this.states.set(next.name, next);
  }
  private async locate(id: ThreadId) {
    const project = await this.resolveProject(id);
    this.chatProjects.set(id, project);
    return project;
  }
  private async outside(project: ProjectId, threads: ReadonlyArray<ThreadId>) {
    const located = await Promise.all(threads.map((id) => this.locate(id)));
    return threads.filter((_, i) => located[i] !== project);
  }
  private covers(state: State, id: ThreadId) {
    const project = this.chatProjects.get(id);
    return state.threads.includes(id) || (state.projects ?? []).some((p) => p === project);
  }
  private enabled(pkg: ExtensionPackage, id: ThreadId) {
    const state = this.states.get(pkg.name);
    return !this.closed && state?.digest === pkg.digest && this.covers(state, id);
  }
  private async active(id: ThreadId) {
    const states = [...this.states.values()].filter((s) => s.threads.length || s.projects?.length);
    if (!states.length) return false;
    await this.locate(id);
    return states.some((s) => this.covers(s, id));
  }
  private reset(name: string, state: State) {
    for (const thread of this.chatProjects.keys()) {
      if (this.covers(state, thread)) continue;
      const key = keyOf(name, thread);
      this.live.delete(key);
      this.reported.delete(key);
      this.withdraw(key, "The extension was turned off before the request was approved.");
      this.revisions.delete(key);
    }
    if (!state.threads.length && !state.projects?.length) {
      this.runtime.stop(name);
      this.entries.delete(name);
    }
    this.syncModelProjects(name);
  }
  private withdraw(key: string, reason: string) {
    const proposal = this.proposals.get(key);
    if (!proposal) return false;
    this.proposals.delete(key);
    proposal.decision.reject(new Error(reason));
    return true;
  }
  private activeProjectsForState(state: State) {
    const projects = new Set<ProjectId>(state.projects ?? []);
    for (const thread of state.threads) {
      const project = this.chatProjects.get(thread);
      if (project) projects.add(project);
    }
    return [...projects];
  }
  /** Keep an already-minted token's project allowlist in step with activation changes. */
  private syncModelProjects(name: string) {
    const existing = this.modelTokens.get(name);
    if (!existing) return;
    const state = this.states.get(name);
    if (!state || state.digest !== existing.digest) {
      this.forgetModelToken(name);
      return;
    }
    const projects = this.activeProjectsForState(state);
    if (projects.length === 0) {
      this.forgetModelToken(name);
      return;
    }
    this.gateway?.setProjects(existing.token, projects);
  }
  async snapshot(threadId?: ThreadId): Promise<ExtensionsSnapshot> {
    await this.ready();
    if (threadId) await this.locate(threadId);
    const packages = await this.packages.list();
    const statuses = packages.map((pkg): ExtensionStatus => {
      const name = pkg.name;
      const state = this.states.get(name);
      const trusted = state?.digest === pkg.digest;
      const threads = trusted ? state.threads : [];
      const projects = (trusted && state.projects) || [];
      const active = threadId
        ? trusted && this.covers(state, threadId)
        : threads.length + projects.length > 0;
      const key = threadId ? keyOf(name, threadId) : null;
      const live = active && key ? this.live.get(key) : undefined;
      const proposal = active && key ? this.proposals.get(key) : undefined;
      const error = key
        ? live?.error
        : [...this.chatProjects.keys()]
            .filter((t) => trusted && this.covers(state, t))
            .map((t) => this.live.get(keyOf(name, t))?.error)
            .find(Boolean);
      return {
        name,
        active,
        trusted,
        threads,
        projects,
        busy: false,
        progress: [],
        ...live,
        ...(active && key && this.reported.has(key) ? { busy: true } : {}),
        ...(error ? { error } : {}),
        ...(proposal && proposal.expires > this.now()
          ? {
              pending: {
                action: proposal.action,
                token: proposal.token,
                confirmation: proposal.confirmation,
              },
            }
          : {}),
      };
    });
    // Nitro can open the gallery inside a thread. Preserve sources and omit only heavy images on progress updates.
    const visible = threadId
      ? packages.map((item) => {
          if (!item.git) return item;
          const { icon: _icon, previewImage: _preview, ...git } = item.git;
          return { ...item, git };
        })
      : packages;
    return {
      packages: visible,
      statuses,
      sources: await this.packages.sources(),
      gitSources: await this.packages.git.sources(),
    };
  }
  subscribe(id: ThreadId | undefined, send: () => void) {
    const listener = (target?: ThreadId) => {
      if (!target || target === id || !id) send();
    };
    this.listeners.add(listener);
    if (id) {
      const watch = this.watches.get(id);
      if (watch) watch.count++;
      else {
        const timer = setInterval(() => {
          void this.event(id, "refresh").catch(() => undefined);
        }, 10000);
        timer.unref();
        this.watches.set(id, { count: 1, timer });
        void this.event(id, "open").catch(() => undefined);
      }
    }
    return () => {
      this.listeners.delete(listener);
      const watch = id && this.watches.get(id);
      if (id && watch && --watch.count === 0) {
        clearInterval(watch.timer);
        this.watches.delete(id);
        void this.event(id, "close").catch(() => undefined);
      }
    };
  }
  close() {
    this.closed = true;
    for (const watch of this.watches.values()) clearInterval(watch.timer);
    this.watches.clear();
    this.listeners.clear();
    for (const name of this.modelTokens.keys()) this.forgetModelToken(name);
    for (const key of this.proposals.keys()) this.withdraw(key, "Extension host is closed.");
    this.packages.git.close();
    this.runtime.close();
  }
  private forgetModelToken(name: string) {
    const existing = this.modelTokens.get(name);
    if (!existing) return;
    this.modelTokens.delete(name);
    this.gateway?.revoke(existing.token);
  }
  private async dataDir(name: string, projectId: string) {
    const directory = NodePath.join(this.dataRoot, safeSegment(name), safeSegment(projectId));
    await NodeFSP.mkdir(directory, { recursive: true, mode: 0o700 });
    return directory;
  }
  /** Projects where the extension is currently active, plus the project asking right now. */
  private activeProjects(name: string, projectId: ProjectId) {
    const state = this.states.get(name);
    const projects = new Set<ProjectId>(state ? this.activeProjectsForState(state) : []);
    projects.add(projectId);
    return [...projects];
  }
  /** The models permission is the gate: without it the extension receives neither variable. */
  private modelEnvironment(pkg: ExtensionPackage, projectId: ProjectId) {
    const existing = this.modelTokens.get(pkg.name);
    if (!this.gateway || !pkg.manifest.permissions.includes("models")) {
      this.forgetModelToken(pkg.name);
      return {};
    }
    const projects = this.activeProjects(pkg.name, projectId);
    let token = existing?.digest === pkg.digest ? existing.token : undefined;
    if (token === undefined) {
      if (existing) this.gateway.revoke(existing.token);
      token = this.gateway.issue({ extension: pkg.name, digest: pkg.digest, projects });
      this.modelTokens.set(pkg.name, { token, digest: pkg.digest });
    } else {
      this.gateway.setProjects(token, projects);
    }
    return { T3_MODEL_URL: this.gateway.url, T3_MODEL_TOKEN: token };
  }
  syncDue() {
    return this.packages.git.syncDue();
  }
  /** Seed suggested default Git catalogs once; a default the user removes never returns. */
  async seedDefaultGitSources(defaults: readonly GitExtensionSourceInput[]) {
    await this.ready();
    await this.packages.git.ensureDefaults(defaults);
  }
  async command(input: ExtensionsCommand, agent = false): Promise<ExtensionsResult> {
    await this.ready();
    if (agent && input.op !== "action") throw new Error("Extensions must be managed by a person.");
    const git = this.packages.git;
    if (input.op === "gitTest" || input.op === "gitSave") {
      if (!input.gitSource) throw new Error("Missing Git catalog settings.");
      if (input.op === "gitTest") return { result: await git.test(input.gitSource) };
      await git.save(input.gitSource);
      return {};
    }
    if (input.op === "gitRemove") {
      if (!input.gitId) throw new Error("Missing Git source.");
      await git.remove(input.gitId);
      return {};
    }
    if (input.op === "gitSync") {
      await git.sync(input.gitId);
      return {};
    }
    if (input.op === "inspect") {
      if (!input.archive) throw new Error("Select an archive.");
      return { packages: [await this.packages.inspect(input.archive)] };
    }
    if (input.op === "search") {
      const packages = await this.packages.search(input.query ?? "", input.includeNpm);
      this.notify();
      return { packages };
    }
    if (input.op === "sources") {
      if (!input.sources) throw new Error("Missing catalogs.");
      await this.packages.setSources(input.sources);
      this.notify();
      return {};
    }
    if (input.op === "install" || input.op === "uninstall" || input.op === "deactivate") {
      return this.serial(async () => {
        const item = input.op === "install" ? await this.packages.install(input) : undefined;
        const name = item?.name ?? requireName(input);
        const state = this.states.get(name) ?? fresh(name);
        const off = input.op === "deactivate";
        const id = off ? input.threadId : undefined;
        const project = off ? input.projectId : undefined;
        const remove = input.op === "uninstall";
        const switching =
          item &&
          (input.replaceSource !== undefined ||
            (state.source !== undefined && state.source !== item.source));
        if (id && !project) {
          const home = await this.locate(id);
          if (home && state.projects?.includes(home))
            throw new Error(
              "This extension is enabled for the whole project. Update this app, then turn it off for the project in Chat extensions.",
            );
        }
        const threads = project ? await this.outside(project, state.threads) : state.threads;
        const next = switching
          ? { ...fresh(name), source: item.source }
          : remove && input.purge
            ? fresh(name)
            : {
                ...state,
                ...(item ? { source: item.source } : {}),
                threads: id || project ? threads.filter((t) => t !== id) : [],
                projects: id || project ? (state.projects ?? []).filter((p) => p !== project) : [],
                digest: off ? state.digest : "",
              };
        await this.save(next);
        this.reset(name, next);
        if (remove) await this.packages.uninstall(name);
        this.notify();
        return item ? { packages: [item] } : {};
      });
    }
    const id = input.threadId;
    const project = input.op === "activate" ? input.projectId : undefined;
    if (!id && !project) throw new Error("Open a saved chat first.");
    const name = requireName(input);
    if (id) await this.locate(id);
    const pkg = (await this.packages.list()).find((item) => item.name === name);
    if (!pkg) throw new Error("This extension is not installed.");
    if (input.digest && input.digest !== pkg.digest)
      throw new Error("Review the installed extension version first.");
    if (input.op === "activate") {
      if (pkg.digest !== input.digest)
        throw new Error("Review the installed extension version first.");
      const scope = id && (await this.resolveScope(id));
      if (scope && project && scope.projectId !== project)
        throw new Error("This chat belongs to another project.");
      await this.serial(async () => {
        await this.packages.verify(name, pkg.digest);
        const state = this.states.get(name) ?? fresh(name);
        const trusted = state.digest === pkg.digest;
        const threads = trusted ? state.threads : [];
        const projects = (trusted && state.projects) || [];
        await this.save({
          ...state,
          source: pkg.source,
          digest: pkg.digest,
          threads: project
            ? await this.outside(project, threads)
            : [...new Set([...threads, ...(id ? [id] : [])])],
          projects: project ? [...new Set([...projects, project])] : projects,
        });
        this.syncModelProjects(name);
        this.notify();
      });
      return id && this.enabled(pkg, id) ? this.run(pkg, id, "open") : {};
    }
    if (!id) throw new Error("Open a saved chat first.");
    const key = keyOf(name, id);
    if (!this.enabled(pkg, id)) throw new Error("This extension is not active in this chat.");
    if (input.op === "reject" || input.op === "approve") {
      if (input.op === "approve" && this.operations.get(key)?.explicit)
        throw new Error("An extension operation is already in progress.");
      const prior = this.proposals.get(key);
      if (!prior || prior.token !== input.token)
        throw new Error("This request is no longer pending.");
      if (input.op === "reject") {
        this.withdraw(key, "The person declined this action. Ask before proposing it again.");
        this.notify(id);
        return {};
      }
      if (prior.expires <= this.now()) {
        this.withdraw(key, "This request has expired.");
        this.notify(id);
        throw new Error("This request has expired.");
      }
      this.proposals.delete(key);
      this.notify(id);
      const reply = this.run(pkg, id, "action", prior.action, prior.args, prior);
      reply.then(prior.decision.resolve, prior.decision.reject);
      return reply;
    }
    if (input.op === "refresh") return this.run(pkg, id, "refresh");
    const action = pkg.manifest.actions.find((a) => a.id === input.action);
    if (
      !action ||
      (agent &&
        (!action.agent || !pkg.manifest.contributes.includes("tools") || action.kind === "local"))
    )
      throw new Error("Action unavailable.");
    if (
      this.proposals.has(key) &&
      this.proposals.get(key)!.expires > this.now() &&
      action.kind === "write"
    )
      throw new Error("Resolve the pending request first.");
    return this.run(pkg, id, action.kind === "write" ? "prepare" : "action", action.id, input.args);
  }
  /**
   * An agent's action. One that needs approval returns the outcome once the person decides. A call
   * that takes longer than a provider keeps its request open returns early; the work goes on.
   */
  async agentAction(input: ExtensionsCommand): Promise<ExtensionsResult> {
    const key = input.name && input.threadId ? keyOf(input.name, input.threadId) : "";
    const work = this.command(input, true).then((reply) =>
      reply.pending ? (this.proposals.get(key)?.decision.promise ?? reply) : reply,
    );
    const { promise: limit, resolve } = Promise.withResolvers<ExtensionsResult>();
    const timer = setTimeout(
      () => resolve(this.proposals.has(key) ? { pending: true } : { result: { running: true } }),
      AGENT_WAIT_MS,
    );
    timer.unref();
    try {
      return await Promise.race([work, limit]);
    } finally {
      clearTimeout(timer);
    }
  }
  async tools(id: ThreadId) {
    await this.ready();
    if (!(await this.active(id))) return [];
    return (await this.packages.list())
      .filter((p) => this.enabled(p, id) && p.manifest.contributes.includes("tools"))
      .map((p) => ({
        name: p.name,
        actions: p.manifest.actions.filter((a) => a.agent && a.kind !== "local"),
      }));
  }
  private async invoke(
    pkg: ExtensionPackage,
    id: ThreadId,
    request: ExtensionRequest,
    progress: (update: string | ExtensionProgress) => void,
  ) {
    let entry = this.entries.get(pkg.name);
    if (!entry || !this.runtime.isRunning(pkg.name)) {
      entry = await this.packages.verify(pkg.name, pkg.digest);
      this.entries.set(pkg.name, entry);
    }
    if (!this.enabled(pkg, id)) throw new Error("Extension access revoked.");
    const timeout =
      request.event === "action" ? 31 * 60_000 : request.event === "context" ? 2000 : 15000;
    const env = this.modelEnvironment(pkg, ProjectId.make(request.projectId));
    return this.runtime.call(pkg.name, entry, request, progress, timeout, undefined, env);
  }
  private async run(
    pkg: ExtensionPackage,
    id: ThreadId,
    event: ExtensionRequest["event"],
    action?: string,
    args: Record<string, unknown> = {},
    prior?: Proposal,
  ): Promise<ExtensionsResult> {
    const name = pkg.name;
    const key = keyOf(name, id);
    const explicit = event === "action" || event === "prepare";
    // A background refresh must not swallow a click or consume a pending approval.
    const running = this.operations.get(key);
    if (running) {
      if (event === "refresh" || event === "close") return {};
      if (explicit && running.explicit)
        throw new Error("An extension operation is already in progress.");
      if (event === "context" && running.explicit) {
        const scope = await this.resolveScope(id);
        const state = this.states.get(name);
        if (!state || !this.enabled(pkg, id)) return {};
        const response = await this.invoke(
          pkg,
          id,
          {
            ...scope,
            threadId: id,
            dataDir: await this.dataDir(name, scope.projectId),
            capabilities,
            event,
            storage: {
              chat: state.chat[id] ?? {},
              project: state.project[scope.projectId] ?? {},
              global: state.global,
            },
          },
          () => {},
        );
        return this.enabled(pkg, id) && response.context !== undefined
          ? { result: response.context }
          : {};
      }
      await running.done;
      if (!this.enabled(pkg, id)) return {};
      return this.run(pkg, id, event, action, args, prior);
    }
    const { promise, resolve } = Promise.withResolvers<void>();
    this.operations.set(key, { done: promise, explicit });
    const last = this.live.get(key);
    const reported = this.reported.has(key);
    let progress: string[] = explicit ? [] : [...(last?.progress ?? [])];
    let publish: ReturnType<typeof setTimeout> | undefined;
    const report = (update: string | ExtensionProgress) => {
      if (!this.enabled(pkg, id)) return;
      if (typeof update === "string") progress = [...progress.slice(-79), update.slice(0, 1024)];
      this.live.set(key, {
        ...this.live.get(key),
        ...(typeof update === "string" ? {} : update),
        progress,
      });
      publish ??= setTimeout(() => {
        publish = undefined;
        if (this.enabled(pkg, id)) this.notify(id);
      }, 200);
    };
    if (explicit) {
      this.live.set(key, { ...last, busy: true, progress });
      this.notify(id);
    }
    try {
      const scope = await this.resolveScope(id);
      const state = this.states.get(name);
      if (!state || !this.enabled(pkg, id)) throw new Error("Extension access revoked.");
      const revision = JSON.stringify([scope.cwd, scope.branch, scope.commit]);
      const prev = this.revisions.get(key);
      this.revisions.set(key, revision);
      const changed = prev !== undefined && prev !== revision;
      if (
        (changed || (this.proposals.get(key)?.expires ?? Infinity) <= this.now()) &&
        this.withdraw(
          key,
          changed
            ? "The workspace changed before the request was approved."
            : "This request has expired.",
        )
      )
        this.notify(id);
      const storage = {
        chat: state.chat[id] ?? {},
        project: state.project[scope.projectId] ?? {},
        global: state.global,
      };
      const request: ExtensionRequest = {
        ...scope,
        threadId: id,
        dataDir: await this.dataDir(name, scope.projectId),
        capabilities,
        storage,
        event: changed && event === "refresh" ? "branch" : event,
        ...(action ? { action, args } : {}),
      };
      const signature = digest([scope, pkg.digest, storage, action, args]);
      if (prior && (signature !== prior.signature || changed))
        throw new Error("Workspace changed. Review the action again.");
      const check = (result: unknown) => {
        if (
          result &&
          typeof result === "object" &&
          "error" in result &&
          typeof result.error === "string"
        )
          throw new Error(result.error);
      };
      if (prior) {
        const pre = await this.invoke(pkg, id, { ...request, event: "prepare" }, report);
        check(pre.result);
        if (
          pre.fingerprint !== prior.fingerprint ||
          pre.confirmation !== prior.confirmation ||
          prior.expires <= this.now()
        )
          throw new Error("Extension state changed. Review the action again.");
        const latest = await this.resolveScope(id);
        if (digest(latest) !== digest(scope))
          throw new Error("Workspace changed. Review the action again.");
        request.fingerprint = prior.fingerprint;
      }
      const response = await this.invoke(pkg, id, request, report);
      if (!this.enabled(pkg, id)) throw new Error("Extension access revoked.");
      if (event !== "context") {
        if (response.busy) this.reported.add(key);
        else this.reported.delete(key);
      }
      check(response.result);
      if (event === "prepare" && action) {
        if (!response.confirmation || !response.fingerprint)
          throw new Error("Extension did not provide an approval summary.");
        const decision = Promise.withResolvers<ExtensionsResult>();
        // Requests from the app have no waiting agent to observe a rejection.
        decision.promise.catch(() => undefined);
        this.withdraw(key, "A newer request replaced this one.");
        this.proposals.set(key, {
          decision,
          token: NodeCrypto.randomUUID(),
          action,
          args,
          confirmation: response.confirmation,
          fingerprint: response.fingerprint,
          signature,
          expires: this.now() + 300000,
        });
        return { pending: true };
      }
      if (response.storage && event !== "context" && pkg.manifest.contributes.includes("storage")) {
        const changes = response.storage;
        await this.serial(async () => {
          if (!this.enabled(pkg, id)) throw new Error("Extension access revoked.");
          const current = this.states.get(name)!;
          const next = {
            ...current,
            ...(changes.chat ? { chat: { ...current.chat, [id]: changes.chat } } : {}),
            ...(changes.project
              ? { project: { ...current.project, [scope.projectId]: changes.project } }
              : {}),
            ...(changes.global ? { global: changes.global } : {}),
          };
          if (Buffer.byteLength(JSON.stringify(next)) > 4 * 1024 * 1024)
            throw new Error("Extension storage full.");
          await this.save(next);
        });
      }
      const { title, detail, steps, html } = response;
      if (
        event !== "context" &&
        (title !== undefined || detail !== undefined || steps !== undefined || html !== undefined)
      ) {
        this.live.set(key, {
          ...(title !== undefined ? { title } : {}),
          ...(detail !== undefined ? { detail } : {}),
          ...(steps ? { steps } : {}),
          ...(html ? { html } : {}),
          progress,
        });
      }
      // The RPC JSON codec rejects an explicitly undefined field, including on view-only replies.
      const result = event === "context" ? response.context : response.result;
      return result === undefined ? {} : { result };
    } catch (error) {
      // A failed or timed-out reply cannot confirm the work is still running.
      if (event !== "context") this.reported.delete(key);
      if (this.enabled(pkg, id))
        this.live.set(key, { ...this.live.get(key), error: errorMessage(error), progress });
      throw error;
    } finally {
      clearTimeout(publish);
      this.operations.delete(key);
      resolve();
      if (this.enabled(pkg, id)) {
        const live = this.live.get(key);
        if (explicit) this.live.set(key, { ...live, busy: false, progress });
        if (
          explicit ||
          reported !== this.reported.has(key) ||
          digest(last ?? {}) !== digest(this.live.get(key) ?? {})
        )
          this.notify(id);
      }
    }
  }
  async event(id: ThreadId, event: ExtensionRequest["event"]) {
    await this.ready();
    if (!(await this.active(id))) return "";
    const items = (await this.packages.list()).filter(
      (pkg) =>
        this.enabled(pkg, id) &&
        (event === "context"
          ? pkg.manifest.contributes.includes("context")
          : event === "message" || event === "settled"
            ? pkg.manifest.contributes.includes("events")
            : true),
    );
    const results = await Promise.all(
      items.map(async (pkg) => {
        try {
          const { result } = await this.run(pkg, id, event);
          return event === "context" && typeof result === "string" && result.trim()
            ? JSON.stringify({ extension: pkg.name, data: result.slice(0, 3000) })
            : "";
        } catch {
          return "";
        }
      }),
    );
    return results.filter(Boolean).join("\n").slice(0, 8192);
  }
}
