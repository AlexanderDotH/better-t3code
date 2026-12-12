// @effect-diagnostics nodeBuiltinImport:off -- Read-only graph construction uses the same workspace boundary as the compiler.
import * as NodePath from "node:path";
import type {
  ProjectCallsiteV1,
  ProjectEntityV1,
  ProjectImportV1,
  ProjectIntelligenceEdge,
  ProjectIntelligenceGraph,
  ProjectIntelligenceNode,
  ProjectIntelligenceRelation,
} from "@t3tools/contracts";

import { redactKnowledgeGraphEvidenceExcerpt } from "../../knowledge-graph/extraction/KnowledgeGraphSecretRedaction.ts";
import { isExcludedProjectPath } from "../runtime/ProjectIndexPathSettings.ts";
import { classify, excludedPathReason, sourceLanguage } from "./inventory.ts";
import { readRelationshipSource } from "./source.ts";
import { readProjectHistory } from "./ProjectRelationshipHistory.ts";
import { extractSourceFacts, type SourceFacts } from "./ProjectRelationshipFacts.ts";

interface InputFile {
  path: string;
  hash: string;
  bytes?: number | undefined;
  language?: string | undefined;
}

interface AnalysisInput {
  cwd: string;
  revision: number;
  files: readonly InputFile[];
  entities: readonly ProjectEntityV1[];
  imports: readonly ProjectImportV1[];
  callsites: readonly ProjectCallsiteV1[];
  excludedPaths: readonly string[];
  excludedFileTypes?: readonly string[];
  gitRef?: string | undefined;
  signal?: AbortSignal | undefined;
  includeHistory?: boolean;
  includeTests?: boolean;
  includeConventions?: boolean;
  memo?: ProjectRelationshipMemo | undefined;
}

/** A workspace owns one memo. Only local facts are reused, never targets or source buffers. */
export class ProjectRelationshipMemo {
  readonly #entries = new Map<string, { facts: SourceFacts; bytes: number }>();
  #bytes = 0;
  readonly #limit: number;
  constructor(limit = 16 * 1024 * 1024) {
    if (!Number.isSafeInteger(limit) || limit < 0)
      throw new RangeError("Invalid relationship cache budget.");
    this.#limit = limit;
  }
  clear() {
    this.#entries.clear();
    this.#bytes = 0;
  }
  read(cwd: string, file: InputFile, kind: string, source: string) {
    const key = [cwd, file.path, file.hash, kind].join("\0");
    const existing = this.#entries.get(key);
    if (existing) {
      this.#entries.delete(key);
      this.#entries.set(key, existing);
      return existing.facts;
    }
    const facts = extractSourceFacts(file.path, source, kind, cwd);
    const bytes =
      512 + 2 * (key.length + JSON.stringify({ ...facts, imports: [...facts.imports] }).length);
    if (bytes > this.#limit) return facts;
    for (const [oldKey, entry] of this.#entries) {
      if (this.#bytes + bytes <= this.#limit) break;
      this.#entries.delete(oldKey);
      this.#bytes -= entry.bytes;
    }
    // Break sliced-string references to the original source before retaining excerpts across revisions.
    const copy = structuredClone(facts);
    this.#entries.set(key, { facts: copy, bytes });
    this.#bytes += bytes;
    return copy;
  }
}

type Node = ProjectIntelligenceNode;
type Provenance = Node["provenance"];
type Source = { path: string; line: number; endLine?: number; excerpt?: string };
const fileId = (path: string) => "file:" + path;
const rootId = "repository:.";
const folderId = (path: string) => (path === "." ? rootId : "directory:" + path);
const staticFact = { provenance: "static", freshness: "current", confidence: 1 } as const;
const inferredFact = { provenance: "inferred", freshness: "current", confidence: 0.65 } as const;
const path = NodePath.posix;
const MAX_SOURCE_FACTS = 150_000;
const MAX_GRAPH_EDGES = 600_000;
const safeText = (s: string) => redactKnowledgeGraphEvidenceExcerpt(s).slice(0, 320);
const reportPattern =
  /(?:^|\/)(?:lcov\.info|[^/]+\.lcov|coverage(?:-summary|-final)?\.json|[^/]*(?:cobertura|coverage)\.xml)$/iu;
const featureName = (value: string) =>
  safeText(value)
    .replace(/([a-z0-9])([A-Z])/gu, "$1 $2")
    .replace(/[-_./]+/gu, " ")
    .trim()
    .replace(/\b[a-z]/gu, (s) => s.toUpperCase())
    .slice(0, 128);

function pathFeature(file: string) {
  const parts = file.split("/");
  for (const key of [
    "features",
    "modules",
    "pages",
    "routes",
    "components",
    "services",
    "controllers",
  ]) {
    const index = parts.lastIndexOf(key);
    if (index < 0 || !parts[index + 1]) continue;
    const candidate = parts[index + 1]!.split(".")[0]!;
    if (candidate && !["index", "ui", "shared"].includes(candidate)) return featureName(candidate);
  }
  const parent = parts.at(-2);
  return parent && !["src", "lib", "test", "tests", "docs", "app", "shared"].includes(parent)
    ? featureName(parent)
    : undefined;
}

function kindFor(file: string) {
  if (reportPattern.test(file)) return "coverage";
  const category = classify(file);
  if (category === "manifest") return "configuration";
  return category === "source" || category === "unsupported" ? "file" : category;
}

function makeGraph() {
  const nodes = new Map<string, Node>();
  const ordinals = new Map<string, number>();
  const edges: ProjectIntelligenceEdge[] = [];
  const edgeKeys = new Set<string>();
  const gaps = new Set<string>();
  let truncated = false;
  function gap(detail: string, cut = false) {
    if (gaps.size < 256) gaps.add(safeText(detail));
    else truncated = true;
    if (cut) truncated = true;
  }
  function addNode(node: Node) {
    if (!nodes.has(node.id)) {
      ordinals.set(node.id, nodes.size);
      nodes.set(node.id, node);
    }
    return node.id;
  }
  function link(
    source: string,
    target: string,
    kind: ProjectIntelligenceRelation,
    evidence: Source,
    provenance: Provenance = "static",
    confidence = provenance === "inferred" ? 0.65 : 1,
    freshness: Node["freshness"] = "current",
  ) {
    const from = ordinals.get(source);
    const to = ordinals.get(target);
    if (from === undefined || to === undefined) return;
    if (source === target && kind !== "calls") return;
    if (edges.length >= MAX_GRAPH_EDGES) {
      gap("The graph reached its relationship limit.", true);
      return;
    }
    // Keep deduplication linear in the edge count even for deeply nested project paths.
    const key = [from, to, kind, ordinals.get(fileId(evidence.path)), evidence.line].join(":");
    if (edgeKeys.has(key)) return;
    edgeKeys.add(key);
    edges.push({
      source,
      target,
      kind,
      ...evidence,
      ...(evidence.excerpt ? { excerpt: safeText(evidence.excerpt) } : {}),
      provenance,
      confidence,
      freshness,
    });
  }
  return {
    nodes,
    edges,
    gap,
    addNode,
    link,
    finish: (revision: number): ProjectIntelligenceGraph => ({
      mode: "full",
      revision,
      nodes: [...nodes.values()],
      edges,
      gaps: [...gaps],
      truncated,
    }),
  };
}

function group<K, V>(groups: Map<K, V[]>, key: K, value: V) {
  const list = groups.get(key);
  if (list) list.push(value);
  else groups.set(key, [value]);
}

// A history association can reinforce a source relationship, never establish membership by itself.
function relatedFeatures(graph: ReturnType<typeof makeGraph>) {
  const { nodes, edges, link } = graph;
  type Signal = { evidence: Source; weight: number; source: boolean };
  const signals = new Map<string, Map<string, Signal>>();
  function observe(subject: Node, neighbor: Node, edge: ProjectIntelligenceEdge) {
    if (
      !subject.path ||
      subject.path === neighbor.path ||
      !neighbor.feature ||
      subject.feature ||
      !subject.id.startsWith("file:") ||
      !["file", "test"].includes(subject.kind)
    )
      return;
    const matches = signals.get(subject.id) ?? new Map<string, Signal>();
    const prior = matches.get(neighbor.feature);
    const source = edge.kind !== "co-changes-with";
    const evidence = {
      path: edge.path,
      line: edge.line,
      ...(edge.excerpt ? { excerpt: edge.excerpt } : {}),
    };
    matches.set(neighbor.feature, {
      evidence: prior?.source ? prior.evidence : evidence,
      source: source || prior?.source === true,
      weight: (prior?.weight ?? 0) + (edge.kind === "tested-by" ? 2 : 1),
    });
    signals.set(subject.id, matches);
  }
  for (const edge of edges) {
    if (!["imports", "renders", "tested-by", "co-changes-with"].includes(edge.kind)) continue;
    const left = nodes.get(edge.source)!;
    const right = nodes.get(edge.target)!;
    observe(left, right, edge);
    observe(right, left, edge);
  }
  for (const [id, matches] of signals) {
    const [best, second] = [...matches].sort((a, b) => b[1].weight - a[1].weight);
    if (!best || !best[1].source || best[1].weight < 2 || best[1].weight === second?.[1].weight)
      continue;
    nodes.set(id, { ...nodes.get(id)!, feature: best[0] });
    link("feature:" + best[0], id, "contains", best[1].evidence, "inferred", 0.6);
  }
}

export async function analyzeProjectRelationships(
  input: AnalysisInput,
): Promise<ProjectIntelligenceGraph> {
  const graph = makeGraph();
  const { nodes, gap, addNode, link } = graph;
  input.signal?.throwIfAborted();
  const files = new Map<string, InputFile>();
  const names = new Map<string, string[]>();
  const definitions = new Map<string, ProjectEntityV1[]>();
  const imports = new Map<string, Set<string>>();
  const manifests = new Map<string, string>();
  const features = new Map<string, string>();
  const css = new Map<string, Source[]>();
  const facts = new Map<string, SourceFacts>();
  addNode({
    id: rootId,
    label: path.basename(input.cwd) || "Project",
    kind: "repository",
    ...staticFact,
  });
  const admit = (file: string) =>
    !!file &&
    file.length <= 4096 &&
    !file.includes("\\") &&
    !file.split("/").some((part) => part === "" || part === "." || part === "..") &&
    !excludedPathReason(file) &&
    !isExcludedProjectPath(file, input);
  const featureFor = (file: string, name: string, evidence: Source) => {
    const id = addNode({ id: "feature:" + name, label: name, kind: "feature", ...inferredFact });
    link(id, fileId(file), "contains", evidence, "inferred");
    features.set(file, name);
  };
  for (const file of input.files) {
    if (!admit(file.path)) continue;
    const kind = kindFor(file.path);
    if (input.includeTests === false && (kind === "test" || kind === "coverage")) continue;
    if (input.includeConventions === false && kind === "rule") continue;
    files.set(file.path, file);
    const id = fileId(file.path);
    const location = { path: file.path, line: 1 };
    const feature = pathFeature(file.path);
    const language = (file.language || sourceLanguage(file.path)).trim().slice(0, 512);
    addNode({
      id,
      kind,
      ...location,
      label: path.basename(file.path),
      ...(language ? { language } : {}),
      ...(feature ? { feature } : {}),
      ...staticFact,
    });
    const stem = path.basename(file.path).split(".")[0]!;
    if (stem && kind === "file" && !/\.(?:css|scss|less|sass)$/i.test(file.path))
      group(names, stem, id);
    const parents: string[] = [];
    for (
      let folder = path.dirname(file.path);
      folder !== "." && !nodes.has(folderId(folder));
      folder = path.dirname(folder)
    )
      parents.push(folder);
    for (const folder of parents.reverse()) {
      const current = folderId(folder);
      addNode({
        id: current,
        kind: "directory",
        label: path.basename(folder),
        path: folder,
        ...staticFact,
      });
      link(folderId(path.dirname(folder)), current, "contains", location);
    }
    link(folderId(path.dirname(file.path)), id, "contains", location);
  }

  // Read only admitted files whose bytes still match the published revision.
  const entries = [...files.values()];
  let factsRemaining = MAX_SOURCE_FACTS;
  for (let start = 0; start < entries.length; start += 8) {
    input.signal?.throwIfAborted();
    const batch = await Promise.all(
      entries.slice(start, start + 8).map(async (file) => {
        try {
          const source = await readRelationshipSource(input.cwd, file, input.signal);
          return { file, source };
        } catch {
          input.signal?.throwIfAborted();
          return { file, source: undefined };
        }
      }),
    );
    for (const { file, source } of batch) {
      const id = fileId(file.path);
      const current = nodes.get(id)!;
      if (source === undefined) {
        nodes.set(id, { ...current, freshness: "stale" });
        gap("Source changed or unavailable: " + file.path);
        continue;
      }
      const detail =
        input.memo && factsRemaining > 0 && source !== null
          ? input.memo.read(input.cwd, file, current.kind, source)
          : extractSourceFacts(
              file.path,
              factsRemaining > 0 ? source : null,
              current.kind,
              input.cwd,
            );
      factsRemaining -=
        detail.references.length +
        detail.styles.length +
        detail.coverage.length +
        detail.imports.size +
        (detail.rpcBindings?.length ?? 0);
      facts.set(file.path, detail);
      if (detail.truncated) gap("Source relationship scan was bounded: " + file.path, true);
      if (detail.problem) gap(file.path + ": " + detail.problem);
      const feature = detail.route
        ? featureName(detail.route.split("/").filter(Boolean)[0] ?? "")
        : current.feature;
      if (feature) featureFor(file.path, feature, { path: file.path, line: detail.routeLine ?? 1 });
      const summary = detail.summary;
      if (summary || feature)
        nodes.set(id, {
          ...current,
          ...(feature ? { feature } : {}),
          ...(summary ? { summary: safeText(summary) } : {}),
        });
      for (const tag of detail.styles)
        group(css, tag.name, { path: file.path, line: tag.line, excerpt: tag.excerpt });
      if (detail.manifest) {
        const pkg = addNode({
          id: "package:" + file.path,
          kind: "package",
          label: safeText(detail.manifest),
          path: file.path,
          line: 1,
          ...staticFact,
        });
        manifests.set(path.dirname(file.path), pkg);
        link(pkg, id, "configured-by", { path: file.path, line: 1 });
      }
    }
  }

  const aliases = new Map<string, string>();
  const freshRecord = (record: {
    filePath: string;
    sourceHash: string;
    freshness: string;
    provenance: string;
  }) =>
    record.provenance !== "llm" &&
    files.get(record.filePath)?.hash === record.sourceHash &&
    record.freshness === "current" &&
    facts.has(record.filePath);
  const sourceAt = (
    record: { filePath: string; range: { startLine: number; endLine: number } },
    excerpt?: string,
  ): Source => ({
    path: record.filePath,
    line: record.range.startLine,
    endLine: record.range.endLine,
    ...(excerpt ? { excerpt } : {}),
  });
  const symbolById = new Map<string, ProjectEntityV1>();
  for (const entity of input.entities) {
    if (!freshRecord(entity)) continue;
    if (entity.kind === "file") {
      aliases.set(entity.id, fileId(entity.filePath));
      continue;
    }
    const source = sourceAt(entity);
    const feature = features.get(entity.filePath);
    addNode({
      id: entity.id,
      kind: "symbol",
      label: safeText(entity.name),
      language: entity.language,
      ...source,
      ...(feature ? { feature } : {}),
      ...(entity.signature ? { summary: safeText(entity.signature) } : {}),
      ...staticFact,
      provenance: entity.provenance === "compiler" ? "compiler" : "static",
    });
    symbolById.set(entity.id, entity);
    group(names, entity.name, entity.id);
    group(definitions, entity.filePath, entity);
  }
  for (const entity of symbolById.values()) {
    const source = sourceAt(entity, entity.signature ?? entity.qualifiedName);
    link(
      fileId(entity.filePath),
      entity.id,
      "declares",
      source,
      entity.provenance === "compiler" ? "compiler" : "static",
    );
    if (entity.containerId && symbolById.has(entity.containerId))
      link(entity.containerId, entity.id, "contains", source);
  }
  const dependency = (name: string) =>
    addNode({ id: "dependency:" + name, kind: "dependency", label: safeText(name), ...staticFact });
  const importedPaths = new Map<string, Map<string, string>>();
  let unresolvedImports = 0;
  let unresolvedCalls = 0;
  for (const record of input.imports) {
    if (!freshRecord(record)) continue;
    const source = fileId(record.filePath);
    const loc = sourceAt(record, record.importText);
    if (record.resolution === "workspace" && record.targetPath && facts.has(record.targetPath)) {
      const imported = imports.get(record.filePath) ?? new Set<string>();
      imported.add(record.targetPath);
      imports.set(record.filePath, imported);
      const specifiers = importedPaths.get(record.filePath) ?? new Map<string, string>();
      specifiers.set(record.specifier, record.targetPath);
      importedPaths.set(record.filePath, specifiers);
      link(
        source,
        fileId(record.targetPath),
        "imports",
        loc,
        record.provenance === "compiler" ? "compiler" : "static",
      );
      if (nodes.get(source)?.kind === "test")
        link(fileId(record.targetPath), source, "tested-by", loc, "inferred");
    } else if (record.resolution === "external" && record.packageName) {
      link(source, dependency(record.packageName), "depends-on", loc);
    } else if (record.resolution === "unresolved") unresolvedImports++;
  }
  for (const call of input.callsites) {
    if (!freshRecord(call)) continue;
    const target = call.targetEntityIds[0];
    if (call.resolution !== "resolved" || !target || !symbolById.has(target)) {
      unresolvedCalls++;
      continue;
    }
    const source = call.callerEntityId
      ? (aliases.get(call.callerEntityId) ?? call.callerEntityId)
      : fileId(call.filePath);
    const location = sourceAt(call, call.expression);
    link(source, target, "calls", location, call.provenance === "compiler" ? "compiler" : "static");
    if (nodes.get(fileId(call.filePath))?.kind === "test")
      link(target, source, "tested-by", location, "inferred", 0.9);
  }
  if (unresolvedImports) gap(unresolvedImports + " unresolved imports.");
  if (unresolvedCalls) gap(unresolvedCalls + " calls without a confirmed target.");
  for (const list of definitions.values())
    list.sort(
      (a, b) => a.range.endLine - a.range.startLine - (b.range.endLine - b.range.startLine),
    );
  const resolveName = (file: string, qualified: string) => {
    const label = qualified.split(/\.|::/u).at(-1)!;
    const binding = facts.get(file)?.imports.get(label);
    const imported = binding ? importedPaths.get(file)?.get(binding.specifier) : undefined;
    const target = binding && binding.name !== "default" ? binding.name : label;
    const candidates = names.get(target) ?? [];
    if (candidates.length > 128) return undefined;
    const owners = new Map<string, string>();
    for (const id of candidates) {
      const owner = nodes.get(id)?.path;
      if (!owner || !facts.has(owner)) continue;
      if (!owners.has(owner) || symbolById.has(id)) owners.set(owner, id);
    }
    if (imported) return owners.get(imported) ?? fileId(imported);
    const local = owners.get(file);
    if (local) return local;
    const dependencies = imports.get(file);
    const linked = [...owners].filter(([entry]) => dependencies?.has(entry));
    if (linked.length === 1) return linked[0]![1];
    if (owners.size === 1) return [...owners.values()][0];
    return undefined;
  };
  const architecture = (label: string) =>
    addNode({ id: "architecture:" + label, kind: "architecture", label, ...inferredFact });
  const folderConfigurations = new Map<string, string[]>();
  const packageByName = new Map<string, string>();
  const rpcAliases = new Map<string, string | null>();
  for (const [file, detail] of facts) {
    const folder = path.dirname(file);
    const id = fileId(file);
    if (detail.manifest) packageByName.set(detail.manifest, "package:" + file);
    for (const binding of detail.rpcBindings ?? []) {
      const { method, line, alias, permission, handler } = binding;
      const endpoint = addNode({
        id: "rpc:" + method,
        kind: "rpc",
        label: method,
        path: file,
        line,
        ...staticFact,
      });
      const location = { path: file, line };
      if (alias) {
        const previous = rpcAliases.get(alias);
        rpcAliases.set(alias, previous === undefined || previous === method ? method : null);
        link(id, endpoint, "invokes-rpc", location);
      }
      if (handler) {
        link(endpoint, id, "uses", location);
        link(id, endpoint, "handles-event", location);
      }
      if (permission) {
        const role = addNode({
          id: "permission:" + permission,
          kind: "permission",
          label: permission,
          path: file,
          line,
          ...staticFact,
        });
        link(endpoint, role, "guarded-by", location);
      }
    }
    if (
      nodes.get(id)?.kind === "rule" ||
      /^(?:\.editorconfig|tsconfig\.json|eslint\.config\..+|vite\.config\..+|\.prettierrc.*|\.oxlintrc.*|\.oxfmtrc.*|.*\.csproj|package.json)$/iu.test(
        path.basename(file),
      )
    )
      group(folderConfigurations, folder, id);
  }
  const unmatched = new Map<string, number>();
  for (const [file, detail] of facts) {
    input.signal?.throwIfAborted();
    const id = fileId(file);
    const node = nodes.get(id)!;
    const kind = node.kind;
    const loc = { path: file, line: 1 };
    const folder = path.dirname(file);
    const pkg = detail.manifest ? "package:" + file : undefined;
    if (kind === "documentation" || kind === "rule") link(id, folderId(folder), "documents", loc);
    if (kind === "configuration") link(folderId(folder), id, "configured-by", loc);
    if (kind === "file" || kind === "test") {
      let dir = folder;
      let packageFound = false;
      while (true) {
        for (const target of folderConfigurations.get(dir) ?? []) {
          const targetNode = nodes.get(target)!;
          if (targetNode.kind === "rule")
            link(target, id, "documents", { path: targetNode.path!, line: 1 });
          else link(id, target, "configured-by", { path: targetNode.path!, line: 1 }, "inferred");
        }
        const scope = manifests.get(dir);
        if (scope && !packageFound) {
          link(scope, id, "contains", loc);
          packageFound = true;
        }
        if (dir === ".") break;
        dir = path.dirname(dir);
      }
    }
    for (const [pattern, label] of [
      [
        /(?:^|\/)(?:main|index|program|app|startup|entry|bin)\.(?:[jt]sx?|cs|py|go|rs|java)$/iu,
        "Application entry points",
      ],
      [
        /(?:^|\/)(?:web|client|frontend|ui|mobile(?:-nitro)?|pages|components)(?:\/|$)|\.(?:jsx|tsx|razor|cshtml)$/iu,
        "Client UI",
      ],
      [
        /(?:^|\/)(?:backend|server|controllers|api|services)(?:\/|$)|Controller\.(?:cs|java)$/iu,
        "Server and API",
      ],
      [/(?:^|\/)(?:domain|models?|entities|contracts?)(?:\/|$)/iu, "Domain models"],
      [
        /(?:^|\/)(?:persistence|migrations|db|storage|repositories)(?:\/|$)|\.sql$/iu,
        "Databases and migrations",
      ],
      [
        /(?:^|\/)(?:auth(?:entication|orization)?|permissions?|security)(?:\/|$)/iu,
        "Authentication and permissions",
      ],
      [/(?:^|\/)(?:workers?|jobs?|queues?|tasks?)(?:\/|$)/iu, "Background processing"],
      [/(?:^|\/)(?:shared|lib|packages)(?:\/|$)/iu, "Shared libraries"],
      [
        /(?:^|\/)(?:\.github\/workflows|\.gitlab-ci|\.circleci|Dockerfile|Makefile|Jenkinsfile|deploy(?:ment)?|ci|infra)(?:[./]|$)|\.tf$/iu,
        "Build and deployment",
      ],
      [/(?:^|\/)(?:docs?|adr|architecture)(?:\/|$)/iu, "Documentation and architecture"],
    ] as const)
      if (pattern.test(file)) link(id, architecture(label), "relates-to", loc, "inferred");
    if (file.endsWith(".razor") || file.endsWith(".cshtml")) {
      if (facts.has(file + ".cs")) link(id, fileId(file + ".cs"), "uses", loc, "inferred", 0.95);
      if (facts.has(file + ".css"))
        link(id, fileId(file + ".css"), "styled-by", { path: file + ".css", line: 1 });
    }
    if (kind === "test") {
      const stem = path
        .basename(file)
        .replace(/(?:\.(?:test|spec|browser|integration|unit)|Tests?|_test)+\.[^.]+$/iu, "")
        .replace(/^test_/u, "")
        .replace(/\.[^.]+$/u, "");
      const targets = (names.get(stem) ?? []).filter((key) => nodes.get(key)?.kind === "file");
      if (targets.length === 1) link(targets[0]!, id, "tested-by", loc, "inferred");
    }
    for (const report of detail.coverage) {
      const target = path.normalize(report.name);
      if (facts.has(target))
        link(
          fileId(target),
          id,
          "tested-by",
          { path: file, line: report.line, excerpt: report.excerpt },
          "observed",
          1,
          "unknown",
        );
      else unmatched.set("coverage records", 1 + (unmatched.get("coverage records") ?? 0));
    }
    const owners = definitions.get(file) ?? [];
    for (const ref of detail.references) {
      const { kind: relation, name, line, category } = ref;
      const evidence = { path: file, line, excerpt: ref.excerpt };
      const source =
        owners.find(
          (entity) =>
            entity.range.startLine <= line &&
            entity.range.endLine >= line &&
            entity.kind !== "variable" &&
            entity.kind !== "property",
        )?.id ?? id;
      if (relation === "styled-by") {
        const selectors = css.get(name) ?? [];
        if (selectors.length > 32) {
          gap("Common CSS selectors with more than 32 matches were skipped.", true);
          continue;
        }
        for (const selector of selectors) {
          const excerpt = selector.excerpt + " ↔ " + file + ":" + line + " " + name;
          link(id, fileId(selector.path), "styled-by", { ...selector, excerpt }, "inferred", 0.85);
        }
        continue;
      }
      if (relation === "documents") {
        const candidate = path.normalize(path.join(folder, name));
        const target = facts.has(candidate)
          ? fileId(candidate)
          : facts.has(name)
            ? fileId(name)
            : resolveName(file, name);
        if (target) link(id, target, relation, evidence, "inferred", 0.8);
        continue;
      }
      if (relation === "depends-on") {
        const depName = name.replaceAll("\\", "/");
        const relative = path.join(folder, depName);
        if (depName.startsWith(".") || (depName.includes("/") && !depName.startsWith("@"))) {
          if (facts.has(relative)) link(pkg ?? id, fileId(relative), relation, evidence);
        } else link(pkg ?? id, packageByName.get(name) ?? dependency(name), relation, evidence);
        continue;
      }
      if (category === "architecture") {
        link(id, architecture(name), relation, evidence, "inferred");
        continue;
      }
      const resolved = resolveName(file, name);
      if (relation === "tested-by") {
        if (resolved && nodes.get(resolved)?.path !== file) {
          link(resolved, id, relation, evidence, "inferred");
          const owner = nodes.get(resolved)?.path;
          if (owner) link(fileId(owner), id, relation, evidence, "inferred");
        }
        continue;
      }
      if (resolved && resolved !== source && category !== "storage") {
        link(source, resolved, relation, evidence, "inferred", 0.85);
        if (source !== id) link(id, resolved, relation, evidence, "inferred", 0.85);
      }
      if (category) {
        const scope = category === "event" || category === "state" ? file + ":" : "";
        const keyName =
          category === "rpc" && relation === "invokes-rpc" ? (rpcAliases.get(name) ?? name) : name;
        const key = addNode({
          id: category + ":" + scope + keyName,
          kind: category,
          label: safeText(keyName),
          path: file,
          line,
          ...staticFact,
        });
        link(source, key, relation, evidence, ref.inferred ? "inferred" : "static");
        if (source !== id && relation === "invokes-rpc")
          link(id, key, relation, evidence, ref.inferred ? "inferred" : "static");
        if (relation === "relates-to" && category === "rpc")
          link(key, id, "relates-to", evidence, "inferred");
      } else if (!resolved) {
        unmatched.set(relation, (unmatched.get(relation) ?? 0) + 1);
      }
    }
  }
  for (const [kind, count] of unmatched) gap(count + " unresolved " + kind + " references.");
  const history = await readProjectHistory(input, (file) => facts.has(file), gap);
  for (const file of history.changed) {
    const id = fileId(file);
    nodes.set(id, { ...nodes.get(id)!, changed: true });
  }
  for (const commit of history.commits) {
    const id = addNode({
      id: "commit:" + commit.sha,
      kind: "commit",
      label: commit.sha.slice(0, 12),
      summary: commit.summary,
      provenance: "observed",
      confidence: 1,
      freshness: "current",
    });
    for (const file of commit.files)
      link(
        id,
        fileId(file),
        "relates-to",
        { path: file, line: 1, excerpt: commit.sha.slice(0, 12) + " " + commit.summary },
        "observed",
      );
  }
  for (const { a, b, count } of history.pairs)
    link(
      fileId(a),
      fileId(b),
      "co-changes-with",
      { path: a, line: 1, excerpt: `${count} shared commits` },
      "inferred",
      Math.min(0.9, 0.5 + count / 20),
    );
  relatedFeatures(graph);
  return graph.finish(input.revision);
}
