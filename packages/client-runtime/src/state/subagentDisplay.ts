import type {
  ModelSelection,
  OrchestrationV2TurnItemStatus,
  OrchestrationV2ThreadShell,
  OrchestrationProjectShell,
  ServerProvider,
} from "@t3tools/contracts";
import { formatModelSlugName, resolveSelectableModel } from "@t3tools/shared/model";
import { fileDisplayName } from "@t3tools/shared/path";
import { parseMarkdownWithMath } from "@t3tools/shared/markdownMath";
import { graphemeCutIndex, trimCutPrefix } from "@t3tools/shared/String";
import type { Nodes } from "mdast";
import { resolveModelShortName } from "../providerClients.ts";
import { isTerminalSubagentStatus } from "./subagentRuntime.ts";
import { mFallback, msg, plural, part } from "gt-i18n";
import type { M } from "gt-i18n";

export function subagentGroupSummary(
  members: ReadonlyArray<{ readonly status: OrchestrationV2TurnItemStatus }>,
  resolve: M = mFallback,
) {
  const active = members.some(
    ({ status }) => status === "pending" || status === "running" || status === "waiting",
  );
  return {
    label: active
      ? resolve(
          msg`${plural(
            { count: members.length },
            {
              one: part`Kicked off ${{ count: members.length }} subagent`,
              other: part`Kicked off ${{ count: members.length }} subagents`,
            },
          )}`,
        )
      : resolve(
          msg`${plural(
            { count: members.length },
            {
              one: part`Ran ${{ count: members.length }} subagent`,
              other: part`Ran ${{ count: members.length }} subagents`,
            },
          )}`,
        ),
    active,
    failed: members.some(({ status }) => status === "failed"),
  };
}

const SUBAGENT_STATUS_COUNTS = {
  working: ({ count }: { count: number }) => msg`${{ count }} working`,
  done: ({ count }: { count: number }) => msg`${{ count }} done`,
  failed: ({ count }: { count: number }) => msg`${{ count }} failed`,
  stopped: ({ count }: { count: number }) => msg`${{ count }} stopped`,
  idle: ({ count }: { count: number }) => msg`${{ count }} idle`,
};

export function summarizeSubagentStatuses(
  statuses: ReadonlyArray<OrchestrationV2TurnItemStatus>,
  resolve: M = mFallback,
): string {
  const counts = { working: 0, done: 0, failed: 0, stopped: 0, idle: 0 };
  for (const status of statuses) {
    if (status === "pending" || status === "running" || status === "waiting") counts.working += 1;
    else if (status === "completed") counts.done += 1;
    else if (status === "failed") counts.failed += 1;
    else if (status === "idle") counts.idle += 1;
    else counts.stopped += 1;
  }
  return (Object.keys(counts) as Array<keyof typeof counts>)
    .filter((key) => counts[key] > 0)
    .map((key) => resolve(SUBAGENT_STATUS_COUNTS[key]({ count: counts[key] })))
    .join(" · ");
}

export function formatSubagentDisplayTitle(title: string): string {
  const displayTitle = title.replace(/^Subagent:\s*/i, "");
  const path = /^\/root\/(?:[^/]+\/)*([^/]+)\/?$/u.exec(displayTitle);
  if (path === null) return displayTitle;

  const name = path[1]!.replace(/[_\s]+/gu, " ").trim();
  return name.replace(/(^|\s)\S/gu, (letter) => letter.toUpperCase()) || displayTitle;
}

export function resolveSubagentMetadata(
  input: {
    readonly model: string | null;
    readonly modelSelection?: Pick<ModelSelection, "model"> | undefined;
    readonly provider?: Pick<ServerProvider, "driver" | "models"> | null | undefined;
    readonly parentThread?:
      | Pick<OrchestrationV2ThreadShell, "projectId" | "worktreePath">
      | null
      | undefined;
    readonly childThread?:
      | Pick<OrchestrationV2ThreadShell, "branch" | "worktreePath">
      | null
      | undefined;
    readonly parentProject?: Pick<OrchestrationProjectShell, "workspaceRoot"> | null | undefined;
    readonly childProject?:
      | Pick<OrchestrationProjectShell, "id" | "title" | "workspaceRoot">
      | null
      | undefined;
  },
  resolve: M = mFallback,
) {
  const model = input.model?.trim() || input.modelSelection?.model.trim();
  const slug = input.provider
    ? resolveSelectableModel(input.provider.driver, model, input.provider.models)
    : model;
  const catalogModel = input.provider?.models.find((candidate) => candidate.slug === slug);
  const reportedLabel = catalogModel
    ? (resolveModelShortName(catalogModel, input.provider?.driver) ?? catalogModel.name)
    : model
      ? formatModelSlugName(model)
      : resolve(msg("Not reported"));
  const qualifier = catalogModel?.subProvider?.trim();
  const modelLabel = qualifier
    ? reportedLabel
        .replace(
          new RegExp(
            `^${qualifier.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:\\s*[.:/-]\\s*|\\s+)`,
            "iu",
          ),
          "",
        )
        .trim() || reportedLabel
    : reportedLabel;
  const parentWorkspace = input.parentThread?.worktreePath ?? input.parentProject?.workspaceRoot;
  const childWorkspace = input.childThread?.worktreePath ?? input.childProject?.workspaceRoot;
  const workspace = [
    ...(input.parentThread &&
    input.childProject &&
    input.childProject.id !== input.parentThread.projectId
      ? [
          {
            label: resolve(msg({ context: "field label" })`Project`),
            value: input.childProject.title,
          },
        ]
      : []),
    ...(parentWorkspace && childWorkspace && parentWorkspace !== childWorkspace
      ? [
          {
            label: input.childThread?.branch
              ? resolve(msg({ context: "field label" })`Branch`)
              : input.childThread?.worktreePath
                ? resolve(msg({ context: "field label" })`Worktree`)
                : resolve(msg({ context: "field label" })`Workspace`),
            value: input.childThread?.branch ?? fileDisplayName(childWorkspace),
          },
        ]
      : []),
  ];
  return { modelLabel, modelSlug: slug ?? model ?? null, workspace };
}

type SubagentDetails = {
  readonly status: OrchestrationV2TurnItemStatus;
  readonly result?: string | null | undefined;
  readonly progress?: string | null | undefined;
};

export function subagentDetailSource(input: SubagentDetails) {
  const terminal = isTerminalSubagentStatus(input.status);
  const preferred = terminal ? input.result : input.progress;
  const fallback = terminal ? input.progress : input.result;
  return preferred?.trimStart() || fallback?.trimStart() || null;
}

export function subagentDetailPreview(input: SubagentDetails): string | null {
  const detail = subagentCardDetail(subagentDetailSource(input));
  return detail && truncateDetail(detail);
}

function truncateDetail(detail: string): string {
  if (detail.length <= 280) return detail;
  const characters: string[] = [];
  let units = 0;
  for (const character of detail) {
    characters.push(character);
    units += character.length;
    if (units > 280) break;
  }
  const cut = graphemeCutIndex(characters, characters.length - 1);
  return `${trimCutPrefix(characters.slice(0, cut).join(""), characters[cut] ?? "")}…`;
}

interface ReportStyle {
  readonly strong?: boolean;
  readonly emphasis?: boolean;
  readonly code?: boolean;
  readonly deleted?: boolean;
}

type SubagentReportPart = ReportStyle & { readonly text: string };

/** The whole row opens the agent. Keep labels and alt text, never nested links or media. */
export function subagentReportParts(detail: string | null | undefined): SubagentReportPart[] {
  // Allow inline delimiters and link destinations to close without parsing an entire report.
  const source = detail
    ?.trimStart()
    .slice(0, 2_048)
    .replace(/[\uD800-\uDBFF]$/, "")
    .trimEnd();
  if (!source || /^Child task ended with status\b/i.test(source)) return [];
  if (!/[\n\r#*`~_[<>&\\]|^(?:[-+]|\d+[.)])\s/.test(source)) {
    return [{ text: source.replace(/\s+/g, " ") }];
  }

  const parts: SubagentReportPart[] = [];
  let separate = false;
  function append(text: string, style: ReportStyle) {
    if (!text) return;
    if (separate && parts.length) parts.push({ text: " · " });
    separate = false;
    parts.push({ text: text.replace(/\s+/g, " "), ...style });
  }
  function visit(node: Nodes, style: ReportStyle) {
    switch (node.type) {
      case "text":
      case "inlineMath":
      case "math":
        return append(node.value, style);
      case "code":
      case "inlineCode":
        return append(node.value, { ...style, code: true });
      case "image":
      case "imageReference":
        return append(node.alt ?? "", style);
      case "break":
        return append(" ", style);
      case "definition":
      case "footnoteDefinition":
        return;
    }
    if (!("children" in node)) return;
    if (node.type === "heading" || node.type === "strong") style = { ...style, strong: true };
    if (node.type === "emphasis") style = { ...style, emphasis: true };
    if (node.type === "delete") style = { ...style, deleted: true };
    const blocks =
      node.type === "root" ||
      node.type === "list" ||
      node.type === "listItem" ||
      node.type === "blockquote" ||
      node.type === "table" ||
      node.type === "tableRow";
    for (const child of node.children) {
      if (blocks) separate = true;
      visit(child, style);
    }
  }
  visit(parseMarkdownWithMath(source), {});
  return parts;
}

export function subagentCardDetail(detail: string | null | undefined): string | null {
  return (
    subagentReportParts(detail)
      .map((part) => part.text)
      .join("")
      .replace(/\s+/g, " ")
      .trim() || null
  );
}

// Older and compact projections can omit the child shell or clear the original prompt.
export function isFetchAgent(
  agent:
    | {
        readonly origin: string;
        readonly title: string | null;
        readonly prompt?: string | null | undefined;
        readonly remoteChild?: unknown;
      }
    | null
    | undefined,
  worker?: OrchestrationV2ThreadShell["fetchWorker"],
): boolean {
  if (agent && (agent.origin !== "app_owned" || agent.remoteChild != null)) return false;
  if (worker) return worker.deepPlanRunId === undefined;
  return (
    !!agent?.title?.startsWith("Fetch: ") && (!agent.prompt || agent.prompt.startsWith("T3 FETCH:"))
  );
}

export function fetchAgentSummary(agent: SubagentDetails): string | null {
  const raw = isTerminalSubagentStatus(agent.status)
    ? agent.result?.trim() || agent.progress
    : agent.progress?.trim() || agent.result;
  if (!raw || /^\s*T3 FETCH:/u.test(raw)) return null;
  // Settled results can arrive as a single line with their Markdown headings flattened.
  const lines = raw
    .slice(0, 8192)
    .replace(
      /^#{1,6}\s+(?:Findings|Results|Befunde|Ergebnisse)\b[ \t]*(?:\*\*[^*]+\*\*:?)?[ \t]*/iu,
      "",
    )
    .split(/\r?\n/u);
  const items = lines.filter((line) => /^\s*(?:[-*•]|\d+[.)])\s+/u.test(line));
  const findings = new Set<string>();
  for (const line of items.length ? items : lines) {
    if (/^\s*(?:#{1,6}\s+.*|\*\*[^*]+\*\*:?|---+|\x60{3}.*)\s*$/u.test(line)) continue;
    const text = subagentCardDetail(
      line.replace(/^\s*(?:[-*•]|\d+[.)])\s+/u, "").replaceAll("**", ""),
    );
    if (!text) continue;
    const preview = truncateDetail(text);
    if (preview) findings.add(preview);
    if (findings.size === 3) break;
  }
  return [...findings].join("\n\n") || null;
}

export function subagentStatusLabel(status: OrchestrationV2TurnItemStatus, resolve: M): string {
  switch (status) {
    case "pending":
    case "running":
      return resolve(msg({ context: "agent status" })`Working`);
    case "waiting":
      return resolve(msg({ context: "agent status" })`Waiting`);
    case "idle":
      return resolve(msg({ context: "agent status" })`Idle`);
    case "completed":
      return resolve(msg({ context: "agent status" })`Completed`);
    case "failed":
      return resolve(msg({ context: "agent status" })`Failed`);
    case "cancelled":
      return resolve(msg({ context: "agent status" })`Cancelled`);
    case "interrupted":
      return resolve(msg({ context: "agent status" })`Interrupted`);
  }
}

export function fetchAgentAlert(
  agent: SubagentDetails,
  resolve: M,
  elapsed?: string | null,
): string {
  const status = subagentStatusLabel(agent.status, resolve);
  return [[status, elapsed].filter(Boolean).join(" · "), fetchAgentSummary(agent)]
    .filter(Boolean)
    .join("\n\n");
}
