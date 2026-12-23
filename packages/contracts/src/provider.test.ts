import { describe, expect, it } from "vite-plus/test";
import * as Schema from "effect/Schema";
import { ThreadId } from "./baseSchemas.ts";
import {
  ProviderSendTurnInput,
  ProviderUploadFeedbackError,
  ProviderUploadFeedbackInput,
  ProviderUploadFeedbackResult,
} from "./provider.ts";
import {
  ProviderEvent,
  ProviderSession,
  ProviderSessionStartInput,
  resolveProviderSessionPurpose,
} from "./betterT3/providerSession.ts";

function getOptionValue(
  options: ReadonlyArray<{ id: string; value: unknown }> | undefined,
  id: string,
): unknown {
  return options?.find((option) => option.id === id)?.value;
}
const decodeProviderUploadFeedbackResult = Schema.decodeUnknownSync(ProviderUploadFeedbackResult);
const decodeProviderUploadFeedbackInput = Schema.decodeUnknownSync(ProviderUploadFeedbackInput);
const decodeProviderEvent = Schema.decodeUnknownSync(ProviderEvent);
const decodeProviderSession = Schema.decodeUnknownSync(ProviderSession);
const decodeProviderSessionStartInput = Schema.decodeUnknownSync(ProviderSessionStartInput);

const decodeProviderSendTurnInput = Schema.decodeUnknownSync(ProviderSendTurnInput);

describe("ProviderSendTurnInput", () => {
  it.each(["image", "file"])(
    "caps total image bytes for %s attachments without charging videos",
    (type) => {
      const image = {
        type,
        id: "image",
        name: "image.png",
        mimeType: "image/png",
        sizeBytes: 10 * 1024 * 1024,
      };
      const video = {
        type: "file",
        id: "video",
        name: "video.mp4",
        mimeType: "video/mp4",
        sizeBytes: 50 * 1024 * 1024,
      };
      expect(
        decodeProviderSendTurnInput({
          threadId: "thread-1",
          attachments: [...Array.from({ length: 8 }, () => image), video],
        }).attachments,
      ).toHaveLength(9);
      expect(() =>
        decodeProviderSendTurnInput({
          threadId: "thread-1",
          attachments: [...Array.from({ length: 8 }, () => image), { ...image, sizeBytes: 1 }],
        }),
      ).toThrow(/80 MiB/);
    },
  );

  it("keeps an unbounded internal transcript handoff separate from the current turn limits", () => {
    const inheritedAttachments = Array.from({ length: 9 }, (_, index) => ({
      type: "file" as const,
      id: `inherited-file-${index}`,
      name: `inherited-${index}.txt`,
      mimeType: "text/plain",
      sizeBytes: 1,
    }));
    const inheritedText = "h".repeat(120_001);

    const parsed = decodeProviderSendTurnInput({
      threadId: "thread-fork",
      input: "new fork message",
      transcriptHandoff: {
        text: inheritedText,
        attachments: inheritedAttachments,
      },
    });

    expect(parsed.input).toBe("new fork message");
    expect(parsed.transcriptHandoff?.text).toBe(inheritedText);
    expect(parsed.transcriptHandoff?.attachments).toHaveLength(9);
    expect(() =>
      decodeProviderSendTurnInput({
        threadId: "thread-fork",
        input: "u".repeat(120_001),
        transcriptHandoff: { text: "inherited" },
      }),
    ).toThrow();
  });
  it("accepts 100 attachments and rejects 101", () => {
    const attachments = Array.from({ length: 100 }, (_, index) => ({
      type: "image",
      id: `image-${index}`,
      name: "image.png",
      mimeType: "image/png",
      sizeBytes: 1,
    }));
    expect(
      decodeProviderSendTurnInput({ threadId: "thread-1", attachments }).attachments,
    ).toHaveLength(100);
    expect(() =>
      decodeProviderSendTurnInput({
        threadId: "thread-1",
        attachments: [...attachments, attachments[0]],
      }),
    ).toThrow();
  });
  it("accepts codex modelSelection", () => {
    const parsed = decodeProviderSendTurnInput({
      threadId: "thread-1",
      modelSelection: {
        provider: "codex",
        model: "gpt-5.3-codex",
        options: [
          { id: "reasoningEffort", value: "xhigh" },
          { id: "fastMode", value: true },
        ],
      },
    });

    expect(parsed.modelSelection?.instanceId).toBe("codex");
    expect(parsed.modelSelection?.model).toBe("gpt-5.3-codex");
    expect(getOptionValue(parsed.modelSelection?.options, "reasoningEffort")).toBe("xhigh");
    expect(getOptionValue(parsed.modelSelection?.options, "fastMode")).toBe(true);
  });
  it("accepts claude modelSelection including ultrathink", () => {
    const parsed = decodeProviderSendTurnInput({
      threadId: "thread-1",
      modelSelection: {
        provider: "claudeAgent",
        model: "claude-sonnet-4-6",
        options: [
          { id: "effort", value: "ultrathink" },
          { id: "fastMode", value: true },
        ],
      },
    });

    expect(parsed.modelSelection?.instanceId).toBe("claudeAgent");
    expect(getOptionValue(parsed.modelSelection?.options, "effort")).toBe("ultrathink");
    expect(getOptionValue(parsed.modelSelection?.options, "fastMode")).toBe(true);
  });
});

describe("provider feedback", () => {
  it("keeps the failed thread and original cause without exposing upstream text", () => {
    const cause = new Error("provider request secret");
    const error = new ProviderUploadFeedbackError({
      threadId: ThreadId.make("thread-1"),
      cause,
    });

    expect(error.threadId).toBe("thread-1");
    expect(error.cause).toBe(cause);
    expect(error.message).toBe("Failed to upload feedback for thread thread-1.");
    expect(error.message).not.toContain("provider request secret");
  });

  it("accepts a thread and an optional feedback reason", () => {
    expect(
      decodeProviderUploadFeedbackInput({
        threadId: "thread-1",
        reason: "The agent stopped early.",
      }),
    ).toEqual({ threadId: "thread-1", reason: "The agent stopped early." });
    expect(decodeProviderUploadFeedbackInput({ threadId: "thread-1" })).toEqual({
      threadId: "thread-1",
    });
  });
  it("returns the shareable Codex feedback identifier", () => {
    expect(decodeProviderUploadFeedbackResult({ feedbackId: "provider-thread-1" })).toEqual({
      feedbackId: "provider-thread-1",
    });
  });
});

describe("ProviderSessionStartInput", () => {
  it("keeps legacy sessions interactive when purpose is absent", () => {
    const parsed = decodeProviderSessionStartInput({
      threadId: "thread-interactive",
      providerInstanceId: "codex",
      runtimeMode: "full-access",
    });

    expect(resolveProviderSessionPurpose(parsed.purpose)).toBe("interactive");
  });

  it("accepts the Fetch worker purpose", () => {
    const parsed = decodeProviderSessionStartInput({
      threadId: "fetch:parent:run:0",
      providerInstanceId: "claude_work",
      runtimeMode: "approval-required",
      purpose: "fetch-worker",
    });

    expect(parsed.purpose).toBe("fetch-worker");
  });

  it("accepts the T3-managed general subagent purpose", () => {
    const parsed = decodeProviderSessionStartInput({
      threadId: "general:parent:worker",
      providerInstanceId: "codex",
      runtimeMode: "full-access",
      purpose: "subagent-worker",
    });

    expect(parsed.purpose).toBe("subagent-worker");
  });

  it("rejects unknown session purposes", () => {
    expect(() =>
      decodeProviderSessionStartInput({
        threadId: "thread-invalid-purpose",
        providerInstanceId: "codex",
        runtimeMode: "full-access",
        purpose: "background",
      }),
    ).toThrow();
  });

  it("accepts an optional freshSession flag", () => {
    const parsed = decodeProviderSessionStartInput({
      threadId: "thread-fresh",
      providerInstanceId: "codex",
      freshSession: true,
      runtimeMode: "full-access",
    });

    expect(parsed.freshSession).toBe(true);
  });

  it("accepts codex-compatible payloads", () => {
    const parsed = decodeProviderSessionStartInput({
      threadId: "thread-1",
      provider: "codex",
      cwd: "/tmp/workspace",
      modelSelection: {
        provider: "codex",
        model: "gpt-5.3-codex",
        options: [
          { id: "reasoningEffort", value: "high" },
          { id: "fastMode", value: true },
        ],
      },
      runtimeMode: "full-access",
    });
    expect(parsed.runtimeMode).toBe("full-access");
    expect(parsed.modelSelection?.instanceId).toBe("codex");
    expect(parsed.modelSelection?.model).toBe("gpt-5.3-codex");
    expect(getOptionValue(parsed.modelSelection?.options, "reasoningEffort")).toBe("high");
    expect(getOptionValue(parsed.modelSelection?.options, "fastMode")).toBe(true);
  });

  it("rejects payloads without runtime mode", () => {
    expect(() =>
      decodeProviderSessionStartInput({
        threadId: "thread-1",
        provider: "codex",
      }),
    ).toThrow();
  });

  it("accepts claude runtime knobs", () => {
    const parsed = decodeProviderSessionStartInput({
      threadId: "thread-1",
      provider: "claudeAgent",
      cwd: "/tmp/workspace",
      modelSelection: {
        provider: "claudeAgent",
        model: "claude-sonnet-4-6",
        options: [
          { id: "thinking", value: true },
          { id: "effort", value: "max" },
          { id: "fastMode", value: true },
        ],
      },
      runtimeMode: "full-access",
    });
    expect(parsed.provider).toBe("claudeAgent");
    expect(parsed.modelSelection?.instanceId).toBe("claudeAgent");
    expect(parsed.modelSelection?.model).toBe("claude-sonnet-4-6");
    expect(getOptionValue(parsed.modelSelection?.options, "thinking")).toBe(true);
    expect(getOptionValue(parsed.modelSelection?.options, "effort")).toBe("max");
    expect(getOptionValue(parsed.modelSelection?.options, "fastMode")).toBe(true);
    expect(parsed.runtimeMode).toBe("full-access");
  });

  it("accepts cursor provider", () => {
    const parsed = decodeProviderSessionStartInput({
      threadId: "thread-1",
      provider: "cursor",
      cwd: "/tmp/workspace",
      runtimeMode: "full-access",
      modelSelection: {
        provider: "cursor",
        model: "composer-2",
        options: [{ id: "fastMode", value: true }],
      },
    });
    expect(parsed.provider).toBe("cursor");
    expect(parsed.modelSelection?.instanceId).toBe("cursor");
    expect(parsed.modelSelection?.model).toBe("composer-2");
    expect(getOptionValue(parsed.modelSelection?.options, "fastMode")).toBe(true);
  });

  it("accepts fork-provided driver kinds as branded slugs", () => {
    const parsed = decodeProviderSessionStartInput({
      threadId: "thread-1",
      provider: "ollama",
      providerInstanceId: "ollama_local",
      cwd: "/tmp/workspace",
      runtimeMode: "full-access",
      modelSelection: {
        instanceId: "ollama_local",
        model: "llama3.3",
      },
    });

    expect(parsed.provider).toBe("ollama");
    expect(parsed.providerInstanceId).toBe("ollama_local");
    expect(parsed.modelSelection?.instanceId).toBe("ollama_local");
  });

  it("normalizes a service-assigned runtime session id", () => {
    const parsed = decodeProviderSessionStartInput({
      threadId: "thread-1",
      provider: "codex",
      providerInstanceId: "codex_personal",
      runtimeSessionId: " runtime-session-1 ",
      runtimeMode: "full-access",
    });

    expect(parsed.runtimeSessionId).toBe("runtime-session-1");
  });
});

describe("providerInstanceId routing key (slice-2 invariant)", () => {
  it("decodes a ProviderSessionStartInput without providerInstanceId (legacy producer)", () => {
    const parsed = decodeProviderSessionStartInput({
      threadId: "thread-1",
      provider: "codex",
      runtimeMode: "full-access",
    });
    expect(parsed.providerInstanceId).toBeUndefined();
  });

  it("decodes a ProviderSessionStartInput with providerInstanceId (post-migration producer)", () => {
    const parsed = decodeProviderSessionStartInput({
      threadId: "thread-1",
      provider: "codex",
      providerInstanceId: "codex_personal",
      runtimeMode: "full-access",
    });
    expect(parsed.providerInstanceId).toBe("codex_personal");
  });

  it("propagates providerInstanceId through ProviderSession decode", () => {
    const session = decodeProviderSession({
      provider: "codex",
      providerInstanceId: "codex_work",
      status: "ready",
      runtimeMode: "full-access",
      threadId: "thread-1",
      createdAt: "2024-01-01T00:00:00Z",
      updatedAt: "2024-01-01T00:00:00Z",
    });
    expect(session.providerInstanceId).toBe("codex_work");
  });

  it("decodes ProviderSession without runtimeSessionId for legacy producers", () => {
    const session = decodeProviderSession({
      provider: "codex",
      providerInstanceId: "codex_work",
      status: "ready",
      runtimeMode: "full-access",
      threadId: "thread-1",
      createdAt: "2024-01-01T00:00:00Z",
      updatedAt: "2024-01-01T00:00:00Z",
    });

    expect(session.runtimeSessionId).toBeUndefined();
  });

  it("propagates runtimeSessionId through ProviderSession decode", () => {
    const session = decodeProviderSession({
      provider: "codex",
      providerInstanceId: "codex_work",
      runtimeSessionId: " runtime-session-1 ",
      status: "ready",
      runtimeMode: "full-access",
      threadId: "thread-1",
      createdAt: "2024-01-01T00:00:00Z",
      updatedAt: "2024-01-01T00:00:00Z",
    });

    expect(session.runtimeSessionId).toBe("runtime-session-1");
  });

  it("decodes ProviderSession for fork-provided driver kinds", () => {
    const session = decodeProviderSession({
      provider: "ollama",
      providerInstanceId: "ollama_local",
      status: "ready",
      runtimeMode: "full-access",
      threadId: "thread-1",
      createdAt: "2024-01-01T00:00:00Z",
      updatedAt: "2024-01-01T00:00:00Z",
    });

    expect(session.provider).toBe("ollama");
    expect(session.providerInstanceId).toBe("ollama_local");
  });

  it("decodes a ProviderEvent carrying both legacy provider and new instance routing", () => {
    const event = decodeProviderEvent({
      id: "event-1",
      kind: "notification",
      provider: "codex",
      providerInstanceId: "codex_personal",
      threadId: "thread-1",
      createdAt: "2024-01-01T00:00:00Z",
      method: "session.created",
    });
    expect(event.provider).toBe("codex");
    expect(event.providerInstanceId).toBe("codex_personal");
  });

  it("decodes a ProviderEvent carrying subagent and provider-thread routing", () => {
    const event = decodeProviderEvent({
      id: "event-subagent-1",
      kind: "notification",
      provider: "codex",
      threadId: "thread-1",
      subagentId: "agent-contracts",
      providerThreadId: "provider-thread-contracts",
      createdAt: "2026-07-30T10:00:00.000Z",
      method: "item/started",
    });

    expect(event.subagentId).toBe("agent-contracts");
    expect(event.providerThreadId).toBe("provider-thread-contracts");
  });

  it("rejects providerInstanceId values that fail the slug pattern (defense in depth)", () => {
    expect(() =>
      decodeProviderSessionStartInput({
        threadId: "thread-1",
        provider: "codex",
        providerInstanceId: "1bad",
        runtimeMode: "full-access",
      }),
    ).toThrow();
  });
});
