import {
  WS_METHODS,
  type EnvironmentId,
  type ExtensionPackage,
  type ExtensionStatus,
  type ScopedProjectRef,
} from "@t3tools/contracts";
import { htmlRenderThemeRule, type HtmlRenderTheme } from "@t3tools/shared/htmlRender";
import type { Atom } from "effect/reactivity";
import type { EnvironmentRegistry } from "../connection/registry.ts";
import { scopeProjectRef } from "../environment/scoped.ts";
import type { EnvironmentProject, EnvironmentThreadShell } from "./models.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

export function createExtensionsEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return {
    list: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:extensions:list",
      tag: WS_METHODS.extensionsSubscribe,
    }),
    command: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:extensions:command",
      tag: WS_METHODS.extensionsCommand,
    }),
  };
}

/**
 * The project a chat's extension switch covers, or null where it covers only that chat: servers
 * before extensions version 3, and subagent or reply chats, which project activation leaves out.
 */
export function extensionSwitchProject(
  projectScoped: boolean,
  thread: Pick<
    EnvironmentThreadShell,
    "environmentId" | "projectId" | "lineage" | "messageReply"
  > | null,
): ScopedProjectRef | null {
  return projectScoped &&
    thread &&
    thread.lineage.relationshipToParent !== "subagent" &&
    thread.messageReply === undefined
    ? scopeProjectRef(thread.environmentId, thread.projectId)
    : null;
}

/** An archived project is listed only while the extension is on there, so it can be turned off. */
export function extensionProjects(
  projects: ReadonlyArray<EnvironmentProject>,
  environmentId: EnvironmentId,
  status: ExtensionStatus | undefined,
) {
  const rows = projects.flatMap((project) => {
    const active = status?.projects?.includes(project.id) === true;
    return project.environmentId === environmentId && (active || project.archivedAt == null)
      ? [{ project, active }]
      : [];
  });
  return rows.sort((a, b) => a.project.title.localeCompare(b.project.title));
}

export function parseExtensionAction(
  data: unknown,
  token?: string,
): { action: string; args: Record<string, unknown> } | null {
  if (typeof data === "string") {
    if (data.length > 65536) return null;
    try {
      data = JSON.parse(data);
    } catch {
      return null;
    }
  }
  if (
    !data ||
    typeof data !== "object" ||
    !("type" in data) ||
    data.type !== "better-t3-action" ||
    !("action" in data) ||
    typeof data.action !== "string" ||
    !data.action ||
    data.action.length > 512 ||
    (token !== undefined && (!("token" in data) || data.token !== token))
  )
    return null;
  const args = "args" in data ? data.args : {};
  if (!args || typeof args !== "object" || Array.isArray(args)) return null;
  try {
    if (JSON.stringify(args).length > 65536) return null;
  } catch {
    return null;
  }
  return { action: data.action, args: args as Record<string, unknown> };
}
export function extensionViewResult(action: string, result: unknown, error?: string) {
  return { type: "better-t3-result", action, result, error };
}

/** Only the host chooses a destination and confirms the exact text with the user. */
export function extensionAgentPrompt(pkg: ExtensionPackage, action: string, result: unknown) {
  if (
    !pkg.manifest.contributes.includes("chat.composer") ||
    !pkg.manifest.actions.some((item) => item.id === action && item.kind === "local") ||
    !result ||
    typeof result !== "object" ||
    !("agentPrompt" in result) ||
    typeof result.agentPrompt !== "string"
  )
    return null;
  const prompt = result.agentPrompt.trim();
  return prompt && prompt.length <= 4000 && !prompt.startsWith("/") && !prompt.includes("\0")
    ? prompt
    : null;
}

/** Above this, a step label no longer fits beside its neighbours in a header or a narrow panel. */
const SHORT_STEP_LABEL = 12;

/**
 * Short labels such as "G1" read as a row of chips. Longer ones are summed up as progress plus the
 * one step that matters now, and need no summary at all once everything went through.
 */
export function extensionSteps(steps: ExtensionStatus["steps"] = []) {
  const finished = steps.filter((step) => step.state === "done" || step.state === "skipped").length;
  return {
    chips: steps.length > 0 && steps.every((step) => step.label.length <= SHORT_STEP_LABEL),
    finished,
    unfinished: steps.length - finished,
    current:
      steps.find((step) => step.state === "active") ??
      steps.find((step) => step.state === "failed"),
  };
}

const VIEW_SIZE_SCRIPT = `<script>new ResizeObserver(()=>parent.postMessage({type:"better-t3-size",height:Math.ceil(document.documentElement.getBoundingClientRect().height)},"*")).observe(document.documentElement)</script>`;

/** The content height a view reports, so its frame leaves no empty space below. */
export function extensionViewHeight(data: unknown) {
  return data &&
    typeof data === "object" &&
    "type" in data &&
    data.type === "better-t3-size" &&
    "height" in data &&
    typeof data.height === "number" &&
    data.height > 0
    ? data.height
    : null;
}

export function extensionViewDocument(html: string, theme: HtmlRenderTheme) {
  return `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'"><meta name="referrer" content="no-referrer"><meta name="viewport" content="width=device-width, initial-scale=1"><style>${htmlRenderThemeRule(theme)}</style>${VIEW_SIZE_SCRIPT}${html}`;
}

// Keep the native message bridge on the outer document. Only the sandboxed child gets package HTML.
export function extensionMobileDocument(html: string, theme: HtmlRenderTheme, token?: string) {
  const encode = (value: string) => JSON.stringify(value).replaceAll("<", "\\u003c");
  return `<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><style>:root{color-scheme:${theme.appearance}}body{margin:0}iframe{color-scheme:${theme.appearance};display:block;width:100%;height:100vh;border:0}</style><iframe sandbox="allow-scripts" referrerpolicy="no-referrer"></iframe>
 <script>
 const frame=document.querySelector("iframe");
 let loaded=false;
 frame.onload=()=>{if(loaded){window.removeEventListener("message",receive);document.removeEventListener("message",receive); frame.remove();} loaded=true};
 function receive(e){
  if(e.source===frame.contentWindow){
    if(e.data?.type==="better-t3-action")window.ReactNativeWebView.postMessage(JSON.stringify({...e.data,token:${encode(token ?? "")}}));
    return;
  }
  let m=e.data;if(typeof m==="string"){try{m=JSON.parse(m)}catch{return}}
  if(m?.type==="better-t3-result")frame.contentWindow.postMessage(m,"*");
 }
 window.addEventListener("message",receive);
 document.addEventListener("message",receive);
 frame.srcdoc=${encode(extensionViewDocument(html, theme))};
 </script>`;
}
export {
  filterExtensionCatalog,
  extensionInstallInput,
  type ExtensionFilters,
} from "./extensionCatalog.ts";
