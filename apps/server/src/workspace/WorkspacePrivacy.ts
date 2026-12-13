const PRIVATE_DIRECTORY = ".t3";

/** `.t3` holds private project data (memory, local state) that must never be staged or exported. */
export function isPrivateProjectPath(relativePath: string): boolean {
  return relativePath
    .replaceAll("\\", "/")
    .split("/")
    .some((part) => part.toLowerCase() === PRIVATE_DIRECTORY);
}
