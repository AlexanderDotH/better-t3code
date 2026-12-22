import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import { HomeDirectory, Platform } from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import { FetchHttpClient } from "effect/http";
import { previewRegistrySkill, validateRegistrySkillFiles } from "../extensionCatalog.ts";
import { skillArchive } from "../testUtils/skillArchive.ts";

import * as ProviderRegistry from "../../provider/ProviderRegistry.ts";
import { ServerConfig } from "../../config.ts";
import { ServerSettingsService } from "../../serverSettings.ts";
import { SkillEngine } from "../Services/SkillEngine.ts";
import { SkillEngineLive } from "./SkillEngine.ts";

const supportsExecutablePermissions = Platform.defaultValue() !== "win32";

function provider(driver: string): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(driver),
    driver: ProviderDriverKind.make(driver),
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "unknown" },
    checkedAt: "2026-01-01T00:00:00Z",
    models: [],
    skills: [],
    slashCommands: [],
  };
}

const makeSkillEngineLayer = (providers: readonly ServerProvider[] = [], refresh = Effect.void) =>
  SkillEngineLive.pipe(
    Layer.provide(
      Layer.mock(ProviderRegistry.ProviderRegistry)({
        getProviders: Effect.succeed(providers),
        refresh: () => Effect.as(refresh, providers),
      }),
    ),
    Layer.provideMerge(ServerSettingsService.layerTest()),
    Layer.provideMerge(
      Layer.fresh(
        ServerConfig.layerTest(process.cwd(), {
          prefix: "t3code-skills-test-",
        }),
      ),
    ),
  );

it.layer(NodeServices.layer)("SkillEngineLive", (it) => {
  it.effect("shares one copy with all providers, then only one, without removing user links", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped();
      const claude = provider("claudeAgent");
      const other = provider("antigravity");
      let refreshes = 0;
      yield* Effect.gen(function* () {
        const engine = yield* SkillEngine;
        const { skill } = yield* engine.create({
          scope: "global",
          name: "check",
          description: "Verify.",
          body: "Instructions.",
        });
        const initial = yield* engine.list({ includeSharing: true });
        assert.deepEqual(initial.skills[0]?.sharing?.target, []);
        const shared = path.join(home, ".agents/skills/check");
        const claudeLink = path.join(home, ".claude/skills/check");
        const otherLink = path.join(home, ".gemini/config/skills/check");
        yield* fs.writeFileString(path.join(path.dirname(skill.path), "helper.md"), "Keep this.");
        const input = { name: skill.name, path: skill.path };
        yield* engine.share({ ...input, target: "all" });
        assert.equal(refreshes, 1);
        for (const link of [claudeLink, otherLink, path.dirname(skill.path)]) {
          assert.equal(yield* fs.readLink(link), shared);
        }
        assert.equal(yield* fs.readFileString(path.join(shared, "helper.md")), "Keep this.");
        const all = yield* engine.list({ includeSharing: true });
        assert.lengthOf(all.skills, 1);
        assert.equal(all.skills[0]?.sharing?.target, "all");
        assert.equal(all.skills[0]?.path, skill.path);
        const renameError = yield* engine
          .rename({ target: { scope: "global", path: skill.path }, newName: "renamed" })
          .pipe(Effect.flip);
        assert.include(renameError.message, "provider links");
        yield* engine.update({ target: { scope: "global", path: skill.path }, body: "Edited." });
        assert.include(yield* fs.readFileString(path.join(claudeLink, "SKILL.md")), "Edited.");

        yield* engine.share({ ...input, target: [claude.instanceId] });
        assert.equal(refreshes, 2);
        assert.isFalse(yield* fs.exists(otherLink));
        assert.isFalse(yield* fs.exists(skill.path));
        assert.equal(yield* fs.readLink(claudeLink), shared);
        const narrowed = yield* engine.list({ includeSharing: true });
        assert.deepEqual(narrowed.skills[0]?.sharing?.target, [claude.instanceId]);
        assert.isTrue(narrowed.skills[0]?.readOnly);
        yield* fs.symlink(shared, otherLink);
        const error = yield* engine
          .share({
            name: "check",
            path: path.join(shared, "SKILL.md"),
            target: [claude.instanceId],
          })
          .pipe(Effect.flip);
        assert.include(error.message, "not created by T3");
        assert.equal(yield* fs.readLink(otherLink), shared);
        assert.equal(refreshes, 2);
      }).pipe(
        Effect.provide(
          makeSkillEngineLayer(
            [claude, other],
            Effect.sync(() => {
              refreshes++;
            }),
          ),
        ),
        Effect.provideService(HomeDirectory, home),
      );
    }),
  );

  it.effect(
    "rejects escaping paths, excluded direct readers and target conflicts before moving a skill",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const home = yield* fs.makeTempDirectoryScoped();
        const claude = provider("claudeAgent");
        const codex = provider("codex");
        const opencode = {
          ...provider("opencode"),
          skills: [
            {
              name: "from-home",
              path: path.join(home, ".agents/skills/from-home/SKILL.md"),
              enabled: true,
            },
          ],
        };
        yield* Effect.gen(function* () {
          const engine = yield* SkillEngine;
          const folder = path.join(home, ".claude/skills/check");
          const file = path.join(folder, "SKILL.md");
          yield* fs.makeDirectory(folder, { recursive: true });
          yield* fs.writeFileString(file, "Original");
          const inventory = yield* engine.list({ includeSharing: true });
          assert.deepEqual(inventory.skills[0]?.sharing, {
            target: [claude.instanceId],
            requiredProviders: [codex.instanceId, opencode.instanceId],
          });
          const input = { name: "check", path: file };
          const invalid = yield* engine
            .share({ ...input, path: path.join(home, "check/SKILL.md"), target: "all" })
            .pipe(Effect.flip);
          assert.include(invalid.message, "known skill folder");
          const excluded = yield* engine
            .share({ ...input, target: [claude.instanceId] })
            .pipe(Effect.flip);
          assert.include(excluded.message, "cannot be excluded");
          const duplicate = path.join(home, ".codex/skills/check");
          yield* fs.makeDirectory(duplicate, { recursive: true });
          yield* fs.writeFileString(path.join(duplicate, "SKILL.md"), "Existing");
          const conflict = yield* engine.share({ ...input, target: "all" }).pipe(Effect.flip);
          assert.include(conflict.message, "already exists");
          assert.equal(yield* fs.readFileString(file), "Original");
          assert.equal(yield* fs.readFileString(path.join(duplicate, "SKILL.md")), "Existing");
          assert.isFalse(yield* fs.exists(path.join(home, ".agents/skills/check")));
        }).pipe(
          Effect.provide(makeSkillEngineLayer([claude, codex, opencode])),
          Effect.provideService(HomeDirectory, home),
        );
      }),
  );

  it.effect(
    "copies a whole skill for one account without exposing it through the shared folder",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const home = yield* fs.makeTempDirectoryScoped();
        const codex = provider("codex");
        const claude = provider("claudeAgent");
        yield* Effect.gen(function* () {
          const engine = yield* SkillEngine;
          const { skill } = yield* engine.create({
            scope: "global",
            name: "check",
            description: "Verify.",
            body: "Original.",
          });
          const input = { name: skill.name, path: skill.path };
          yield* fs.writeFileString(path.join(path.dirname(skill.path), "helper.md"), "Keep this.");
          yield* engine.share({ ...input, target: "all" });
          const copy = { ...input, copyAs: "check-2", override: true, target: [claude.instanceId] };
          yield* engine.share(copy);
          yield* Effect.flip(engine.share(copy));
          assert.isFalse(yield* fs.exists(path.join(home, ".agents/skills/check-2")));
          const inventory = yield* engine.list({ includeSharing: true });
          assert.equal(inventory.skills[0]?.sharing?.target, "all");
          const local = inventory.skills[1]!;
          assert.deepEqual(local.sharing?.target, [claude.instanceId]);
          assert.equal(local.sharing?.overrideOf, "check");
          assert.equal(
            yield* fs.readFileString(path.join(home, ".claude/skills/check-2/helper.md")),
            "Keep this.",
          );
          yield* engine.update({
            target: { scope: "global", path: local.path },
            body: "Independent.",
          });
          const expand = (providerInstanceId: string) =>
            engine.rewritePromptForProvider({ prompt: "/check", providerInstanceId });
          assert.include(yield* expand(claude.instanceId), "Independent.");
          assert.include(yield* expand(codex.instanceId), "Original.");
          const saved = { name: local.name, path: local.path, target: [claude.instanceId] };
          yield* engine.share({ ...saved, enabled: false });
          assert.include(yield* expand(claude.instanceId), "Original.");
          yield* engine.share({ ...saved, target: [codex.instanceId], enabled: true });
          assert.include(yield* expand(codex.instanceId), "Independent.");
          assert.include(yield* expand("codex-other"), "Original.");
          const moved = yield* engine.list({ includeSharing: true });
          assert.deepEqual(moved.skills[1]?.sharing?.target, [codex.instanceId]);
          assert.isFalse(yield* fs.exists(path.join(home, ".claude/skills/check-2")));
          yield* engine.delete({ target: { scope: "global", path: local.path } });
          assert.isFalse(yield* fs.exists(path.join(home, ".codex/skills/check-2")));
          assert.include(yield* expand(codex.instanceId), "Original.");
        }).pipe(
          Effect.provide(
            makeSkillEngineLayer([
              claude,
              codex,
              { ...codex, instanceId: ProviderInstanceId.make("codex-other") },
            ]),
          ),
          Effect.provideService(HomeDirectory, home),
        );
      }),
  );

  it.effect("restores the original skill if a provider link cannot be created", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped();
      const claudeLink = path.join(home, ".claude/skills/check");
      yield* Effect.gen(function* () {
        const engine = yield* SkillEngine;
        const { skill } = yield* engine.create({
          scope: "global",
          name: "check",
          description: "Verify.",
          body: "Original.",
        });
        const failure = yield* engine
          .share({
            name: "check",
            path: skill.path,
            target: "all",
          })
          .pipe(Effect.flip);
        assert.include(failure.message, "Could not move");
        assert.equal((yield* fs.lstat(path.dirname(skill.path))).type, "Directory");
        assert.include(yield* fs.readFileString(skill.path), "Original.");
        assert.isFalse(yield* fs.exists(path.join(home, ".agents/skills/check")));
      }).pipe(
        Effect.provide(makeSkillEngineLayer([provider("claudeAgent")])),
        Effect.provideService(HomeDirectory, home),
        Effect.provideService(FileSystem.FileSystem, {
          ...fs,
          symlink: (from, to) =>
            fs.symlink(from, to === claudeLink ? path.join(home, "missing", "link") : to),
        }),
      );
    }),
  );

  it.effect("installs an author's renamed skill under its current name in isolated state", () => {
    const repository = "renamed-install/skills";
    const archive = skillArchive([
      {
        path: "skills/hunt-a-handle/SKILL.md",
        contents:
          "---\nname: hunt-a-handle\ndescription: Follow usernames\n---\nRead reference/checks.md",
      },
      { path: "skills/hunt-a-handle/reference/checks.md", contents: "Confirm identity." },
    ]);
    return Effect.gen(function* () {
      const engine = yield* SkillEngine;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const preview = yield* previewRegistrySkill({
        source: repository + "/username-osint",
      }).pipe(Effect.provide(FetchHttpClient.layer));
      assert.equal(preview.source, repository + "/hunt-a-handle");
      const result = yield* engine.installRegistry({
        source: preview.source,
        contentHash: preview.contentHash,
        scope: "global",
      });
      assert.equal(result.skill.name, "hunt-a-handle");
      assert.equal(
        yield* fs.readFileString(path.join(path.dirname(result.skill.path), "reference/checks.md")),
        "Confirm identity.",
      );
      const duplicate = yield* engine
        .installRegistry({
          source: repository + "/username-osint",
          contentHash: preview.contentHash,
          scope: "global",
        })
        .pipe(Effect.flip);
      assert.include(duplicate.message, "already exists");
      yield* engine.delete({ target: { scope: "global", name: result.skill.name } });
    }).pipe(
      Effect.provide(makeSkillEngineLayer()),
      Effect.provideService(
        FetchHttpClient.Fetch,
        Object.assign(
          async (request: Parameters<typeof fetch>[0]) => {
            const url = new URL(String(request));
            if (url.host === "api.github.com")
              return Response.json([
                {
                  body: "| Old | New |\n|---|---|\n| username-osint | hunt-a-handle |",
                },
              ]);
            assert.equal(url.href, "https://codeload.github.com/" + repository + "/zip/HEAD");
            return new Response(new Uint8Array(archive));
          },
          { preconnect: () => {} },
        ),
      ),
    );
  });

  it.effect(
    "installs complete registry skills, rejects replacements, and removes supporting files",
    () => {
      const files = [
        {
          path: "SKILL.md",
          contents:
            "---\nname: registry-review\ndescription: Review changes\n---\nRead references/checks.md",
        },
        { path: "references/checks.md", contents: "Check edge cases." },
        { path: "assets/icon.png", contents: "iVBOR/8A", encoding: "base64" as const },
        { path: "scripts/check.sh", contents: "#!/bin/sh\necho checked\n", executable: true },
      ];
      return Effect.gen(function* () {
        const engine = yield* SkillEngine;
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const input = {
          source: "example/skills/registry-review",
          contentHash: validateRegistrySkillFiles(files).contentHash,
          scope: "global" as const,
        };
        const changed = yield* engine
          .installRegistry({ ...input, contentHash: "0".repeat(64) })
          .pipe(Effect.flip);
        assert.include(changed.message, "changed after the preview");
        const result = yield* engine.installRegistry(input);
        const directory = path.dirname(result.skill.path);
        assert.equal(
          yield* fs.readFileString(path.join(directory, "references/checks.md")),
          "Check edge cases.",
        );
        assert.equal(yield* fs.readFileString(result.skill.path), files[0]!.contents);
        assert.deepEqual(
          [...(yield* fs.readFile(path.join(directory, "assets/icon.png")))],
          [137, 80, 78, 71, 255, 0],
        );
        // Windows exposes read/write bits, so check executable permissions on POSIX hosts.
        if (supportsExecutablePermissions) {
          assert.equal(
            (yield* fs.stat(path.join(directory, "scripts/check.sh"))).mode & 0o111,
            0o111,
          );
        }
        const prompt = yield* engine.rewritePromptForProvider({
          providerInstanceId: "codex",
          prompt: "/registry-review changes",
        });
        assert.include(prompt, result.skill.path);
        assert.include(prompt, "references/checks.md");
        const duplicate = yield* engine.installRegistry(input).pipe(Effect.flip);
        assert.include(duplicate.message, "already exists");
        assert.equal(yield* fs.readFileString(result.skill.path), files[0]!.contents);
        yield* engine.delete({ target: { scope: "global", name: result.skill.name } });
        assert.isFalse(yield* fs.exists(directory));
      }).pipe(
        Effect.provide(makeSkillEngineLayer()),
        Effect.provideService(
          FetchHttpClient.Fetch,
          Object.assign(
            async () =>
              new Response(
                new Uint8Array(
                  skillArchive(
                    files.map((file) => ({
                      path: "skills/registry-review/" + file.path,
                      contents: file.encoding
                        ? Buffer.from(file.contents, file.encoding)
                        : file.contents,
                      mode: file.executable ? 0o100755 : 0o100644,
                    })),
                  ),
                ),
              ),
            { preconnect: () => {} },
          ),
        ),
      );
    },
  );
  it.effect("creates, lists, enables, disables, and expands T3-owned skills", () =>
    Effect.gen(function* () {
      const skillEngine = yield* SkillEngine;

      const created = yield* skillEngine.create({
        scope: "global",
        name: "review",
        description: "Review changed code.",
        body: "# Guidance\n\nReview code carefully.",
        enabled: false,
      });

      assert.equal(created.skill.enabled, false);
      assert.equal(created.skill.providerInstanceId, undefined);

      const disabledRewrite = yield* skillEngine.rewritePromptForProvider({
        providerInstanceId: "claudeAgent",
        prompt: "/review this diff",
      });
      assert.equal(disabledRewrite, "/review this diff");

      const enabled = yield* skillEngine.setEnabled({
        target: {
          scope: "global",
          path: created.skill.path,
        },
        enabled: true,
      });
      assert.equal(enabled.skill.enabled, true);
      const threadOff = yield* skillEngine.rewritePromptForProvider({
        providerInstanceId: "codex",
        prompt: "/review $review",
        toolOverrides: { skills: { review: false } },
      });
      assert.equal(threadOff, "/review $review");

      const listed = yield* skillEngine.list({ includeBody: true });
      assert.deepEqual(
        listed.skills.map((skill) => ({
          name: skill.name,
          enabled: skill.enabled,
          body: skill.body,
        })),
        [
          {
            name: "review",
            enabled: true,
            body: "# Guidance\n\nReview code carefully.",
          },
        ],
      );

      const rewritten = yield* skillEngine.rewritePromptForProvider({
        providerInstanceId: "opencode",
        prompt: "/review this diff",
      });
      assert.include(rewritten, '<t3-skill name="review">');
      assert.include(rewritten, "Review code carefully.");
      assert.notMatch(rewritten, /(^|\s)\/review(?=\s|$)/);
    }).pipe(Effect.provide(makeSkillEngineLayer())),
  );

  it.effect("lists project skills for the matching project cwd", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const skillEngine = yield* SkillEngine;
      const projectCwd = yield* fs.makeTempDirectoryScoped({
        prefix: "t3code-skill-project-",
      });

      yield* skillEngine.create({
        scope: "global",
        name: "global-review",
        description: "Review any code.",
        body: "# Guidance\n\nReview all code.",
      });
      yield* skillEngine.create({
        scope: "project",
        name: "project-review",
        description: "Review this project.",
        body: "# Guidance\n\nReview project conventions.",
        projectId: ProjectId.make("project_1"),
        projectCwd,
      });

      const listed = yield* skillEngine.list({
        projectId: ProjectId.make("project_1"),
        projectCwd,
      });

      assert.deepEqual(
        listed.skills.map((skill) => ({
          name: skill.name,
          scope: skill.scope,
          path: path.relative(projectCwd, skill.path),
        })),
        [
          {
            name: "project-review",
            scope: "project",
            path: ".t3code/skills/project-review/SKILL.md",
          },
          {
            name: "global-review",
            scope: "global",
            path: path.relative(projectCwd, listed.skills[1]!.path),
          },
        ],
      );
    }).pipe(Effect.provide(makeSkillEngineLayer())),
  );

  it.effect("expands the project skill when a global skill has the same name", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const skillEngine = yield* SkillEngine;
      const projectCwd = yield* fs.makeTempDirectoryScoped({
        prefix: "t3code-skill-precedence-",
      });

      yield* skillEngine.create({
        scope: "global",
        name: "review",
        description: "Global review.",
        body: "Use the global review instructions.",
      });
      yield* skillEngine.create({
        scope: "project",
        name: "review",
        description: "Project review.",
        body: "Use the project-specific review instructions.",
        projectId: ProjectId.make("project_1"),
        projectCwd,
      });

      const rewritten = yield* skillEngine.rewritePromptForProvider({
        providerInstanceId: "claudeAgent",
        projectCwd,
        prompt: "/review this diff",
      });

      assert.include(rewritten, "Use the project-specific review instructions.");
      assert.notInclude(rewritten, "Use the global review instructions.");
    }).pipe(Effect.provide(makeSkillEngineLayer())),
  );

  it.effect(
    "updates, renames, disables, and deletes project skills while rejecting system edits",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const skillEngine = yield* SkillEngine;
        const projectCwd = yield* fs.makeTempDirectoryScoped({
          prefix: "t3code-skill-lifecycle-",
        });
        const projectId = ProjectId.make("project_lifecycle");

        const created = yield* skillEngine.create({
          scope: "project",
          name: "draft",
          description: "Initial description.",
          body: "Initial body.",
          projectId,
          projectCwd,
        });
        const updated = yield* skillEngine.update({
          target: {
            scope: "project",
            path: created.skill.path,
            projectId,
            projectCwd,
          },
          description: "Updated description.",
          body: "Updated body.",
        });
        assert.equal(updated.skill.description, "Updated description.");
        assert.equal(updated.skill.body, "Updated body.");

        const disabled = yield* skillEngine.setEnabled({
          target: {
            scope: "project",
            path: updated.skill.path,
            projectId,
            projectCwd,
          },
          enabled: false,
        });
        const renamed = yield* skillEngine.rename({
          target: {
            scope: "project",
            path: disabled.skill.path,
            projectId,
            projectCwd,
          },
          newName: "final",
        });
        assert.equal(renamed.skill.name, "final");
        assert.equal(renamed.skill.enabled, false);

        const afterDelete = yield* skillEngine.delete({
          target: {
            scope: "project",
            path: renamed.skill.path,
            projectId,
            projectCwd,
          },
        });
        assert.deepEqual(afterDelete.skills, []);

        const systemError = yield* skillEngine
          .update({
            target: {
              scope: "system",
              path: "/external/skills/system/SKILL.md",
            },
            body: "This must not be written.",
          })
          .pipe(Effect.flip);
        assert.include(systemError.message, "read-only");
      }).pipe(Effect.provide(makeSkillEngineLayer())),
  );
});
