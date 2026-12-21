// @effect-diagnostics nodeBuiltinImport:off -- The hook accepts a native Readable as its stdin boundary.
import * as NodeStream from "node:stream";

import { describe, expect, it } from "vite-plus/test";

import {
  codexResourceGovernorHookLaunchConfiguration,
  RESOURCE_PROTECTION_CONFIGURATION_ENV,
  RESOURCE_PROTECTION_TOKEN_ENV,
  RESOURCE_PROTECTION_URL_ENV,
  runCodexResourceGovernorHook,
} from "./CodexResourceGovernorHook.ts";

function hookInput(toolName: string, agentId?: string): NodeStream.Readable {
  return NodeStream.Readable.from([
    JSON.stringify({
      hook_event_name: "PreToolUse",
      session_id: "session-1",
      turn_id: "turn-1",
      tool_use_id: "tool-use-1",
      tool_name: toolName,
      ...(agentId ? { agent_id: agentId } : {}),
    }),
  ]);
}

function lifecycleHookInput(
  hookEventName: "UserPromptSubmit" | "Stop" | "SubagentStart" | "SubagentStop",
  input: { readonly turnId?: string; readonly agentId?: string } = {},
): NodeStream.Readable {
  return NodeStream.Readable.from([
    JSON.stringify({
      hook_event_name: hookEventName,
      session_id: "session-1",
      ...(input.turnId ? { turn_id: input.turnId } : {}),
      ...(input.agentId ? { agent_id: input.agentId } : {}),
    }),
  ]);
}

function hookEnvironment(): NodeJS.ProcessEnv {
  return {
    [RESOURCE_PROTECTION_URL_ENV]: "http://127.0.0.1:43123/internal/codex-admit",
    [RESOURCE_PROTECTION_TOKEN_ENV]: "secret-token",
    [RESOURCE_PROTECTION_CONFIGURATION_ENV]: "codex-config-key",
  };
}

describe("CodexResourceGovernorHook", () => {
  it.each([
    "spawn_agent",
    "Agent",
    "collaboration.spawn_agent",
    "mcp__t3_code__spawn_agent",
    "mcp__t3-code__subagent_spawn",
    "spawn_agents_on_csv",
  ])("blocks a subagent calling %s before requesting admission", async (toolName) => {
    const output: string[] = [];
    let requests = 0;
    await runCodexResourceGovernorHook({
      input: hookInput(toolName, "child-agent"),
      environment: hookEnvironment(),
      fetch: async () => {
        requests++;
        return Response.json({ admitted: true });
      },
      write: (value) => output.push(value),
    });
    expect(JSON.parse(output[0] ?? "{}").hookSpecificOutput).toMatchObject({
      permissionDecision: "deny",
      permissionDecisionReason: expect.stringContaining("Subagents cannot spawn"),
    });
    expect(requests).toBe(0);
  });

  it("blocks a T3 worker even when the provider reports it as a root", async () => {
    const output: string[] = [];
    await runCodexResourceGovernorHook({
      input: hookInput("spawn_agent"),
      nestingGuardOnly: true,
      leafWorker: true,
      environment: {},
      write: (value) => output.push(value),
    });
    expect(JSON.parse(output[0] ?? "{}").hookSpecificOutput.permissionDecision).toBe("deny");
  });

  it("allows root delegation without a resource admission service", async () => {
    const output: string[] = [];
    await runCodexResourceGovernorHook({
      input: hookInput("spawn_agent"),
      nestingGuardOnly: true,
      environment: {},
      write: (value) => output.push(value),
    });
    expect(JSON.parse(output[0] ?? "{}").hookSpecificOutput.permissionDecision).toBe("allow");
  });

  it("retains the nesting ban with oversized tool input", async () => {
    const output: string[] = [];
    await runCodexResourceGovernorHook({
      input: NodeStream.Readable.from([
        JSON.stringify({
          tool_input: { prompt: "x".repeat(128 * 1024) },
          hook_event_name: "PreToolUse",
          tool_name: "spawn_agent",
          tool_use_id: "nested-start",
          agent_id: "child-agent",
        }),
      ]),
      environment: {},
      write: (value) => output.push(value),
    });
    expect(JSON.parse(output[0] ?? "{}").hookSpecificOutput.permissionDecisionReason).toContain(
      "Subagents cannot spawn",
    );
  });

  it("keeps ordinary subagent tools available", async () => {
    const output: string[] = [];
    await runCodexResourceGovernorHook({
      input: hookInput("shell", "child-agent"),
      environment: {},
      write: (value) => output.push(value),
    });
    expect(JSON.parse(output[0] ?? "{}").hookSpecificOutput.permissionDecision).toBe("allow");
  });

  it("builds an additive synchronous PreToolUse hook for native subagent tools", () => {
    const configuration = codexResourceGovernorHookLaunchConfiguration({
      executablePath: "/opt/node 24/bin/node",
      serverEntryPath: "/opt/t3 code/bin.mjs",
    });

    expect(configuration?.globalArgs).toEqual(["--dangerously-bypass-hook-trust"]);
    expect(configuration?.appServerArgs[0]).toBe("-c");
    expect(configuration?.appServerArgs[1]).toContain("hooks.PreToolUse=");
    expect(configuration?.appServerArgs[1]).toContain("spawn_agent|Agent");
    // Codex 0.178 exits on unknown -c fields; its hook schema spells this one in camelCase.
    expect(configuration?.appServerArgs[1]).toContain(
      'statusMessage="Subagent wartet auf freien Speicher"',
    );
    expect(configuration?.appServerArgs[1]).toContain("resource-governor-hook");
    expect(configuration?.appServerArgs.join(" ")).toContain("hooks.UserPromptSubmit=");
    expect(configuration?.appServerArgs.join(" ")).toContain("hooks.Stop=");
    expect(configuration?.appServerArgs.join(" ")).toContain("hooks.SubagentStart=");
    expect(configuration?.appServerArgs.join(" ")).toContain("hooks.SubagentStop=");
  });

  it("installs the worker guard without memory-admission lifecycle hooks", () => {
    const configuration = codexResourceGovernorHookLaunchConfiguration({
      executablePath: "/opt/node",
      serverEntryPath: "/opt/t3/bin.mjs",
      resourceProtection: false,
      leafWorker: true,
    });
    const overrides = configuration?.appServerArgs.filter((value) => value.startsWith("hooks."));
    expect(overrides).toHaveLength(1);
    expect(overrides?.[0]).toContain("--nesting-guard-only --leaf-worker");
    const encodedMatcher = /matcher=("(?:\\\\.|[^"\\\\])*")/u.exec(overrides?.[0] ?? "")?.[1];
    const matcher = new RegExp(JSON.parse(encodedMatcher ?? '""'), "u");
    for (const name of [
      "spawn_agent",
      "Agent",
      "collaboration.spawn_agent",
      "mcp__t3_code__subagent_spawn",
    ]) {
      expect(matcher.test(name)).toBe(true);
    }
    expect(matcher.test("shell")).toBe(false);
  });

  it("holds root turns from prompt submission through Stop", async () => {
    const requests: Array<Record<string, unknown>> = [];
    const fetchImpl: (...args: Parameters<typeof fetch>) => ReturnType<typeof fetch> = async (
      _input,
      init,
    ) => {
      requests.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return Response.json({ admitted: true });
    };

    await runCodexResourceGovernorHook({
      input: lifecycleHookInput("UserPromptSubmit", { turnId: "turn-1" }),
      environment: hookEnvironment(),
      fetch: fetchImpl,
      write: () => undefined,
    });
    await runCodexResourceGovernorHook({
      input: lifecycleHookInput("Stop", { turnId: "turn-1" }),
      environment: hookEnvironment(),
      fetch: fetchImpl,
      write: () => undefined,
    });

    expect(requests).toEqual([
      {
        action: "admit-root-turn",
        configurationKey: "codex-config-key",
        lifecycleId: "turn-1",
      },
      { action: "release-root-turn", lifecycleId: "turn-1" },
    ]);
  });

  it("extracts lifecycle metadata without retaining an oversized prompt", async () => {
    const requests: Array<Record<string, unknown>> = [];
    await runCodexResourceGovernorHook({
      input: NodeStream.Readable.from([
        JSON.stringify({
          prompt: "x".repeat(128 * 1024),
          hook_event_name: "UserPromptSubmit",
          session_id: "session-oversized",
          turn_id: "turn-oversized",
        }),
      ]),
      environment: hookEnvironment(),
      fetch: async (_input, init) => {
        requests.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        return Response.json({ admitted: true });
      },
      write: () => undefined,
    });

    expect(requests).toEqual([
      {
        action: "admit-root-turn",
        configurationKey: "codex-config-key",
        lifecycleId: "turn-oversized",
      },
    ]);
  });

  it("confirms and releases native subagents by their stable agent id", async () => {
    const requests: Array<Record<string, unknown>> = [];
    const output: string[] = [];
    const fetchImpl: (...args: Parameters<typeof fetch>) => ReturnType<typeof fetch> = async (
      _input,
      init,
    ) => {
      requests.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return Response.json({ admitted: true });
    };

    await runCodexResourceGovernorHook({
      input: lifecycleHookInput("SubagentStart", { agentId: "agent-1" }),
      environment: hookEnvironment(),
      fetch: fetchImpl,
      write: (value) => output.push(value),
    });
    await runCodexResourceGovernorHook({
      input: lifecycleHookInput("SubagentStop", { agentId: "agent-1" }),
      environment: hookEnvironment(),
      fetch: fetchImpl,
      write: (value) => output.push(value),
    });

    expect(requests).toEqual([
      {
        action: "confirm-subagent",
        configurationKey: "codex-config-key",
        agentId: "agent-1",
      },
      { action: "release-subagent", agentId: "agent-1" },
    ]);
    expect(output.map((value) => JSON.parse(value))).toEqual([{}, {}]);
  });

  it("waits through a transient endpoint failure and forwards the exact configuration", async () => {
    const output: string[] = [];
    const waits: number[] = [];
    const requests: Array<{ readonly url: string; readonly init?: RequestInit }> = [];
    let attempts = 0;
    const fetchImpl: (...args: Parameters<typeof fetch>) => ReturnType<typeof fetch> = async (
      input,
      init,
    ) => {
      requests.push({ url: String(input), ...(init ? { init } : {}) });
      attempts += 1;
      return attempts === 1
        ? new Response(null, { status: 503 })
        : Response.json({ admitted: true });
    };

    await runCodexResourceGovernorHook({
      input: hookInput("spawn_agent"),
      environment: hookEnvironment(),
      fetch: fetchImpl,
      write: (value) => output.push(value),
      wait: async (milliseconds) => {
        waits.push(milliseconds);
      },
    });

    expect(requests).toHaveLength(2);
    expect(requests[0]?.init?.headers).toEqual({
      authorization: "Bearer secret-token",
      "content-type": "application/json",
    });
    expect(JSON.parse(String(requests[0]?.init?.body))).toEqual({
      action: "admit-subagent",
      configurationKey: "codex-config-key",
      lifecycleId: "tool-use-1",
    });
    expect(waits).toEqual([250]);
    expect(JSON.parse(output[0] ?? "{}").hookSpecificOutput.permissionDecision).toBe("allow");
  });

  it("denies only the cancelled admission and leaves unrelated tools alone", async () => {
    const cancelledOutput: string[] = [];
    await runCodexResourceGovernorHook({
      input: hookInput("Agent"),
      environment: hookEnvironment(),
      fetch: async () => new Response(null, { status: 409 }),
      write: (value) => cancelledOutput.push(value),
    });
    expect(JSON.parse(cancelledOutput[0] ?? "{}").hookSpecificOutput.permissionDecision).toBe(
      "deny",
    );

    const unrelatedOutput: string[] = [];
    let called = false;
    await runCodexResourceGovernorHook({
      input: hookInput("shell"),
      environment: {},
      fetch: async () => {
        called = true;
        return Response.json({ admitted: true });
      },
      write: (value) => unrelatedOutput.push(value),
    });
    expect(called).toBe(false);
    expect(JSON.parse(unrelatedOutput[0] ?? "{}").hookSpecificOutput.permissionDecision).toBe(
      "allow",
    );
  });
});
