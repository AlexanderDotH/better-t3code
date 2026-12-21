import {
  SkillEngineError,
  type ServerProvider,
  type SkillDescriptor,
  type SkillShareInput,
  type SkillShareResult,
} from "@t3tools/contracts";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";
import * as Schema from "effect/Schema";
import { isValidSkillName, parseSkillFile } from "./skillFile.ts";

const folders = new Map([
  ["claudeAgent", ".claude/skills"],
  ["codex", ".codex/skills"],
  ["opencode", ".config/opencode/skills"],
  ["cursor", ".cursor/skills"],
  ["fx", ".fx/skills"],
  ["antigravity", ".gemini/config/skills"],
]);

// Machine snapshots can be empty before a provider's first workspace scan.
const directReaders = new Set(["codex", "cursor", "fx"]);

export function skillLinkTargets(
  path: Path.Path,
  home: string,
  state: string,
  snapshots: readonly ServerProvider[],
) {
  const shared = path.resolve(home, ".agents/skills");
  const t3 = path.resolve(state, "skills");
  const providers = snapshots
    .filter((provider) => provider.enabled)
    .map((provider) => {
      const folder = folders.get(provider.driver);
      const readsShared = (skill: ServerProvider["skills"][number]) =>
        skill.path.startsWith(shared + path.sep) || skill.path.startsWith("~/.agents/skills/");
      return {
        id: provider.instanceId,
        root: folder ? path.resolve(home, folder) : undefined,
        direct:
          directReaders.has(provider.driver) ||
          provider.skills.some(readsShared) ||
          provider.workspaceSnapshots?.some((snapshot) => snapshot.skills.some(readsShared)) ===
            true,
      };
    });
  const requiredProviders = providers.filter((p) => p.direct).map((p) => p.id);
  const roots = new Set([t3, shared]);
  for (const provider of providers) if (provider.root) roots.add(provider.root);
  return { home, state, t3, shared, providers, requiredProviders, roots };
}
type Targets = ReturnType<typeof skillLinkTargets>;

export const listSharedSkills = Effect.fn("SkillEngine.listSharedSkills")(function* (
  targets: Targets,
  scan: (
    root: string,
  ) => Effect.Effect<readonly SkillDescriptor[], never, FileSystem.FileSystem | Path.Path>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  // T3's path wins so editing a linked skill continues to use its original id.
  const groups = new Map<string, { skill: SkillDescriptor; roots: Set<string> }>();
  for (const root of targets.roots) {
    const skills = yield* scan(root);
    yield* Effect.forEach(
      skills,
      (skill) =>
        Effect.gen(function* () {
          const file = yield* fs.realPath(skill.path).pipe(Effect.orElseSucceed(() => skill.path));
          const group = groups.get(file);
          if (group) group.roots.add(root);
          else groups.set(file, { skill, roots: new Set([root]) });
        }),
      { concurrency: 12, discard: true },
    );
  }
  const result: SkillDescriptor[] = [];
  for (const { skill, roots } of groups.values()) {
    const central = roots.has(targets.shared);
    const ids = targets.providers
      .filter((p) => (p.root && roots.has(p.root)) || (p.direct && central))
      .map((p) => p.id);
    const local = roots.has(targets.t3);
    const all =
      central &&
      local &&
      ids.length > 0 &&
      targets.providers.every((p) => !p.root || roots.has(p.root));
    if (!local && ids.length === 0) continue;
    const valid =
      isValidSkillName(skill.name) && path.basename(path.dirname(skill.path)) === skill.name;
    result.push({
      ...skill,
      readOnly: !local,
      ...(!local && ids[0] ? { providerInstanceId: ids[0] } : {}),
      ...(valid
        ? { sharing: { target: all ? "all" : ids, requiredProviders: targets.requiredProviders } }
        : {}),
    });
  }
  return result;
});

const ownersSchema = Schema.fromJsonString(Schema.Record(Schema.String, Schema.String));
const readOwners = Schema.decodeUnknownEffect(ownersSchema);
const encodeOwners = Schema.encodeEffect(ownersSchema);
const isSkillEngineError = Schema.is(SkillEngineError);

const inspect = Effect.fn("SkillEngine.inspectSkillLink")(function* (file: string) {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs.lstat(file).pipe(
    Effect.catchIf(
      (error) => error.reason._tag === "NotFound",
      () => Effect.undefined,
    ),
  );
});

// A user-created symlink to the very same skill is not ours to unlink.
function linkId(info: FileSystem.File.Info) {
  return [
    info.dev,
    Option.getOrNull(info.ino),
    Option.getOrNull(info.birthtime)?.getTime(),
    Option.getOrNull(info.mtime)?.getTime(),
  ].join(":");
}

const checkRoot = Effect.fn("SkillEngine.checkSkillRoot")(function* (
  targets: Targets,
  root: string,
) {
  const path = yield* Path.Path;
  const base = root === targets.t3 ? targets.state : targets.home;
  for (let folder = root; folder !== path.resolve(base); folder = path.dirname(folder)) {
    const info = yield* inspect(folder);
    if (info && info.type !== "Directory") {
      return yield* new SkillEngineError({
        message: `The skill folder '${folder}' is a link or file.`,
      });
    }
  }
});

export const shareSkill = Effect.fn("SkillEngine.shareSkill")(
  function* (targets: Targets, input: SkillShareInput) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { name, target } = input;
    const source = path.dirname(input.path);
    const root = path.dirname(source);
    if (
      !isValidSkillName(name) ||
      !targets.roots.has(root) ||
      input.path !== path.join(root, name, "SKILL.md")
    ) {
      return yield* new SkillEngineError({
        message: "Only global skills from a known skill folder can be shared.",
      });
    }
    const all = target === "all";
    const wanted = new Set<string>();
    const warnings: SkillShareResult["warnings"][number][] = [];
    if (all || target.length === 0) wanted.add(targets.t3);
    if (
      !all &&
      target.some((id) => !targets.providers.some((p) => p.id === id && (p.root || p.direct)))
    ) {
      return yield* new SkillEngineError({
        message: "The selected provider has no supported skill folder.",
      });
    }
    for (const provider of targets.providers) {
      if (!all && !target.includes(provider.id)) {
        if (provider.direct) {
          return yield* new SkillEngineError({
            message: `${provider.id} reads ~/.agents/skills directly and cannot be excluded.`,
          });
        }
        continue;
      }
      if (provider.root) wanted.add(provider.root);
      else if (!provider.direct)
        warnings.push({
          providerInstanceId: provider.id,
          message: "This provider has no supported skill folder.",
        });
    }
    if (
      !all &&
      targets.providers.some((p) => p.root && wanted.has(p.root) && !target.includes(p.id))
    ) {
      return yield* new SkillEngineError({
        message: "These provider instances use the same skill folder. Select them together.",
      });
    }

    for (const folder of targets.roots) yield* checkRoot(targets, folder);
    const destination = path.join(targets.shared, name);
    const central = yield* inspect(destination);
    const sourceInfo = yield* inspect(source);
    if (!sourceInfo || (yield* inspect(input.path))?.type !== "File") {
      return yield* new SkillEngineError({
        message: "The skill no longer exists or SKILL.md is a link.",
      });
    }
    const linked = sourceInfo.type === "SymbolicLink";
    if (
      linked &&
      (!central || (yield* fs.realPath(source)) !== (yield* fs.realPath(destination)))
    ) {
      return yield* new SkillEngineError({ message: "T3 cannot move an external skill link." });
    }
    const move = !linked && source !== destination;
    if (central && (move || central.type !== "Directory")) {
      return yield* new SkillEngineError({
        message: `A different skill named '${name}' already exists in ~/.agents/skills.`,
      });
    }
    if (target.length === 0 && root === targets.t3 && !linked) return { warnings };
    const parsed = parseSkillFile(yield* fs.readFileString(input.path));
    if (parsed.name && parsed.name !== name) {
      return yield* new SkillEngineError({
        message: "The skill name does not match the folder name.",
      });
    }

    const manifest = path.join(targets.state, "skill-links", name + ".json");
    const manifestDir = yield* inspect(path.dirname(manifest));
    const manifestFile = yield* inspect(manifest);
    if (
      (manifestDir && manifestDir.type !== "Directory") ||
      (manifestFile && manifestFile.type !== "File")
    ) {
      return yield* new SkillEngineError({
        message: "T3 cannot write the skill link record through a symlink.",
      });
    }
    const owners: Record<string, string> = manifestFile
      ? { ...(yield* readOwners(yield* fs.readFileString(manifest))) }
      : {};
    const add: string[] = [];
    const remove: string[] = [];
    for (const folder of targets.roots) {
      if (folder === targets.shared) continue;
      const link = path.join(folder, name);
      const info = yield* inspect(link);
      if (!info || (move && link === source)) {
        if (wanted.has(folder)) add.push(link);
        continue;
      }
      const matches =
        info.type === "SymbolicLink" &&
        path.resolve(folder, yield* fs.readLink(link)) === destination;
      if (wanted.has(folder)) {
        if (!matches)
          return yield* new SkillEngineError({
            message: `A different skill named '${name}' already exists in ${folder}.`,
          });
      } else if (matches) {
        if (owners[link] !== linkId(info)) {
          return yield* new SkillEngineError({
            message: `The link in ${folder} was not created by T3. Remove it manually first.`,
          });
        }
        remove.push(link);
      }
    }

    const undo: Effect.Effect<void, PlatformError.PlatformError, FileSystem.FileSystem>[] = [];
    yield* Effect.gen(function* () {
      if (move) {
        yield* fs.makeDirectory(targets.shared, { recursive: true });
        yield* fs.rename(source, destination);
        undo.push(
          Effect.gen(function* () {
            if (!(yield* inspect(source))) yield* fs.rename(destination, source);
          }),
        );
      }
      for (const link of add) {
        yield* fs.makeDirectory(path.dirname(link), { recursive: true });
        yield* fs.symlink(destination, link);
        const id = linkId(yield* fs.lstat(link));
        owners[link] = id;
        undo.push(
          Effect.gen(function* () {
            const info = yield* fs.lstat(link);
            if (info.type === "SymbolicLink" && linkId(info) === id) yield* fs.remove(link);
          }),
        );
      }
      // Stage obsolete links so rollback restores their original identity.
      for (const link of remove) {
        const tmp = yield* fs.makeTempDirectoryScoped({
          directory: path.dirname(link),
          prefix: ".t3-share-",
        });
        const backup = path.join(tmp, "link");
        const info = yield* fs.lstat(link);
        if (info.type !== "SymbolicLink" || linkId(info) !== owners[link]) {
          return yield* new SkillEngineError({
            message: "The skill link changed. Refresh and try again.",
          });
        }
        yield* fs.rename(link, backup);
        undo.push(
          Effect.gen(function* () {
            if (!(yield* inspect(link))) yield* fs.rename(backup, link);
          }),
        );
        delete owners[link];
      }
      yield* writeFileStringAtomically({
        filePath: manifest,
        contents: yield* encodeOwners(owners),
      });
    }).pipe(
      Effect.onError(() =>
        Effect.forEach(undo.reverse(), (rollback) => rollback.pipe(Effect.ignore({ log: true })), {
          discard: true,
        }),
      ),
      Effect.scoped,
      Effect.uninterruptible,
    );
    return { warnings };
  },
  Effect.mapError((cause) =>
    isSkillEngineError(cause)
      ? cause
      : new SkillEngineError({ message: "Could not move the skill or update its links.", cause }),
  ),
);
