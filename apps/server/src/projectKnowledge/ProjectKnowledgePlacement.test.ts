import { describe, expect, it } from "vite-plus/test";

import {
  describeDirectory,
  instructionFileCandidates,
  placementScore,
  rankDirectories,
} from "./ProjectKnowledgePlacement.ts";
import { parseQuery } from "./ProjectKnowledgeRanking.ts";

const toolkits = [
  "apps/server/src/mcp/toolkits/core.test.ts",
  ...["agent-ui", "html", "project-memory", "device"].flatMap((name) => [
    `apps/server/src/mcp/toolkits/${name}/tools.ts`,
    `apps/server/src/mcp/toolkits/${name}/handlers.ts`,
    `apps/server/src/mcp/toolkits/${name}/handlers.test.ts`,
  ]),
];

describe("describeDirectory", () => {
  it("recognizes one folder per item with shared file names", () => {
    const shape = describeDirectory("apps/server/src/mcp/toolkits", toolkits);
    expect(shape.pattern).toBe("one folder per toolkit with handlers.ts, tools.ts and tests");
    expect(shape.representatives).toContain("apps/server/src/mcp/toolkits/agent-ui/tools.ts");
  });

  it("describes flat folders by case, extension, tests beside them and a shared word", () => {
    const files = [
      "SettingsAboutRouteScreen.tsx",
      "SettingsAuthRouteScreen.tsx",
      "SettingsAuthRouteScreen.test.tsx",
      "SettingsDevicesRouteScreen.tsx",
      "SettingsDevicesRouteScreen.test.tsx",
      "settings-page-targets.ts",
    ].map((name) => `apps/mobile/src/features/settings/${name}`);
    expect(describeDirectory("apps/mobile/src/features/settings", files).pattern).toBe(
      "PascalCase.tsx with a .test.tsx beside it, often starting with Settings",
    );
  });

  it("reports no pattern when names disagree", () => {
    expect(describeDirectory("misc", ["misc/a_b.py", "misc/CamelCase.ts"]).pattern).toBe("");
  });
});

describe("placement ranking", () => {
  it("puts a new toolkit into the folder of toolkits", () => {
    const query = parseQuery("new MCP toolkit for calendars");
    const ranked = rankDirectories({
      query,
      files: [],
      directories: ["apps/server/src/mcp", "apps/server/src/mcp/toolkits", "evals/mcp-tool-use"],
    });
    const best = ranked
      .map((candidate) => ({
        directory: candidate.directory,
        score: placementScore(
          query,
          candidate,
          candidate.directory.endsWith("toolkits") ? toolkits : [],
        ),
      }))
      .sort((left, right) => right.score - left.score)[0];
    expect(best?.directory).toBe("apps/server/src/mcp/toolkits");
  });

  it("lists instruction files nearest first", () => {
    expect(instructionFileCandidates("apps/web")).toEqual([
      "apps/web/AGENTS.md",
      "apps/web/CLAUDE.md",
      "apps/AGENTS.md",
      "apps/CLAUDE.md",
      "AGENTS.md",
      "CLAUDE.md",
    ]);
  });
});
