import { describe, expect, it } from "vite-plus/test";

import {
  fetchAgentSummary,
  isFetchAgent,
  subagentDetailPreview,
  subagentReportParts,
} from "./subagentDisplay.ts";

describe("subagentDetailPreview", () => {
  it("keeps report structure and emphasis without exposing link or image targets", () => {
    const result = [
      "### Aufnahmeliste für `apps/mobile`",
      "",
      "**Ohne Testverbindung**",
      "",
      "- [Einstellungen](https://example.test/a_(b)) öffnen",
      "- ![Vorschau](https://example.test/preview.png)",
    ].join("\n");
    const parts = subagentReportParts(result);
    expect(parts).toContainEqual({ text: "Aufnahmeliste für ", strong: true });
    expect(parts).toContainEqual({ text: "apps/mobile", strong: true, code: true });
    expect(parts).toContainEqual({ text: "Ohne Testverbindung", strong: true });
    expect(subagentDetailPreview({ status: "completed", result })).toBe(
      "Aufnahmeliste für apps/mobile · Ohne Testverbindung · Einstellungen öffnen · Vorschau",
    );
  });

  it("preserves literal Markdown in code, globs and identifiers", () => {
    expect(
      subagentDetailPreview({
        status: "running",
        progress: "Checking `**raw**` in src/**/foo_bar.ts",
      }),
    ).toBe("Checking **raw** in src/**/foo_bar.ts");
    expect(subagentReportParts("Child task ended with status failed")).toEqual([]);
  });

  it("prefers progress for live work and results for settled work", () => {
    const details = { progress: "Reading files", result: "Found two\n  problems" };
    expect(subagentDetailPreview({ ...details, status: "running" })).toBe("Reading files");
    expect(subagentDetailPreview({ ...details, status: "completed" })).toBe("Found two problems");
    expect(
      subagentDetailPreview({ status: "failed", progress: "Last progress", result: " " }),
    ).toBe("Last progress");
    expect(subagentDetailPreview({ status: "pending" })).toBeNull();
  });

  it("cuts long previews without splitting a grapheme", () => {
    const preview = (prefix: string, grapheme: string) =>
      subagentDetailPreview({
        status: "running",
        progress: `${prefix}${grapheme}${"x".repeat(9)}`,
      });
    expect(preview("a".repeat(278), "🇺🇸")).toBe(`${"a".repeat(278)}…`);
    expect(preview("a".repeat(276), "👩‍💻")).toBe(`${"a".repeat(276)}…`);
    expect(preview("a".repeat(279), "e\u0301")).toBe(`${"a".repeat(279)}…`);
  });
});

describe("Fetch workers", () => {
  it("recognizes compacted Fetch tasks without redirecting regular or Deep Plan agents", () => {
    const task = { origin: "app_owned", title: "Fetch: Inspect", prompt: "" };
    expect(isFetchAgent(task)).toBe(true);
    expect(isFetchAgent(undefined, { commandExecutionPolicy: "deny" })).toBe(true);
    expect(isFetchAgent({ ...task, prompt: "Review this file" })).toBe(false);
    expect(isFetchAgent({ ...task, origin: "provider_native" })).toBe(false);
    expect(
      isFetchAgent({ ...task, title: "Deep Plan: Inspect", prompt: "T3 FETCH: READ-ONLY" }),
    ).toBe(false);
  });

  it("shows only concise plain-text findings and avoids echoing the worker instructions", () => {
    const result =
      "## Findings\n**Confirmed**\n- [app.ts](/private/app.ts) handles input.\n- **Two**\n- Three\n- Four";
    expect(fetchAgentSummary({ status: "completed", result })).toBe(
      "app.ts handles input.\n\nTwo\n\nThree",
    );
    expect(
      fetchAgentSummary({
        status: "completed",
        result: "## Findings **Confirmed** - Entry point is index.ts",
      }),
    ).toBe("Entry point is index.ts");
    expect(fetchAgentSummary({ status: "running", progress: "T3 FETCH: READ-ONLY" })).toBeNull();
    expect(
      fetchAgentSummary({
        status: "failed",
        result: "Permission denied",
        progress: "Reading files",
      }),
    ).toBe("Permission denied");
  });
});
