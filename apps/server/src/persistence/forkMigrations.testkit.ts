import { forkMigrationManifest } from "./forkMigrationHistory.ts";
import { migrationManifest } from "./Migrations.ts";
import { migrationManifest as legacyForkManifest } from "./Migrations/LegacyForkMigrations.ts";

type MigrationFile = readonly [id: number, name: string | undefined];

const fileKey = ([id, name]: MigrationFile) => `${id}_${name}`;
const upstreamFiles = new Set(migrationManifest.map(fileKey));
const forkFiles = new Set(
  [...forkMigrationManifest, ...legacyForkManifest]
    .map(fileKey)
    .filter((file) => !upstreamFiles.has(file)),
);

/** Fork migrations share the folder with upstream's, which registers every file it finds there. */
export const withoutForkMigrationFiles = <File extends MigrationFile>(files: ReadonlyArray<File>) =>
  files.filter((file) => !forkFiles.has(fileKey(file)));
