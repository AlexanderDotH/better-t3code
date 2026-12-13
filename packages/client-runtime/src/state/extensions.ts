import { WS_METHODS, type ExtensionPackage } from "@t3tools/contracts";
import type { Atom } from "effect/reactivity";
import type { EnvironmentRegistry } from "../connection/registry.ts";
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

export function extensionViewDocument(html: string) {
  return `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'"><meta name="referrer" content="no-referrer"><meta name="viewport" content="width=device-width, initial-scale=1">${html}`;
}

// Keep the native message bridge on the outer document. Only the sandboxed child gets package HTML.
export function extensionMobileDocument(html: string, token?: string) {
  const encode = (value: string) => JSON.stringify(value).replaceAll("<", "\\u003c");
  return `<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><style>body{margin:0}iframe{display:block;width:100%;height:100vh;border:0}</style><iframe sandbox="allow-scripts" referrerpolicy="no-referrer"></iframe>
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
 frame.srcdoc=${encode(extensionViewDocument(html))};
 </script>`;
}
export {
  filterExtensionCatalog,
  extensionInstallInput,
  type ExtensionFilters,
} from "./extensionCatalog.ts";
