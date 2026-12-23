import { useRef } from "react";

/**
 * Which list changes count as a disclosure for the sidebar's row motion: a folder, the Older
 * projects shelf or more settled rows opening is one deliberate change and may move many rows.
 */
export function useBetterT3SidebarListMotion(input: {
  readonly projectFolders: ReadonlyArray<{
    readonly group: { readonly projectKey: string };
    readonly collapsed: boolean;
    readonly canShowLess: boolean;
    readonly settled: { readonly open: boolean; readonly visibleCount: number };
  }> | null;
  readonly olderProjectsExpanded: boolean;
  readonly settledVisibleCount: number;
  readonly workingShelfExpanded: boolean;
  readonly snoozedShelfExpanded: boolean;
  readonly settledShelfExpanded: boolean;
  readonly showEmptyState: boolean;
}) {
  const { projectFolders } = input;
  // Shelves sit at the bottom, so an opening shelf's rows ride its header up from below and would
  // cross any shelf header beneath it. Only the lowest shelf animates.
  const lowestShelfExpanded =
    projectFolders === null ? input.settledShelfExpanded : input.snoozedShelfExpanded;
  const shelfLayoutKey = [
    projectFolders === null ? input.workingShelfExpanded : null,
    projectFolders === null ? input.snoozedShelfExpanded : null,
    input.showEmptyState,
  ].join(":");
  // Opening or closing part of the list is one deliberate change, so it may move more rows than
  // micro-motion otherwise allows. Sorted so folders reordering by activity is not a disclosure.
  const disclosureKey = [
    projectFolders
      ?.filter((folder) => folder.collapsed || folder.canShowLess)
      .map((folder) => `${folder.group.projectKey}:${folder.collapsed}`)
      .toSorted()
      .join("\n") ?? "",
    input.olderProjectsExpanded,
    input.settledVisibleCount,
  ].join("\0");
  // These disclosures stay instant without micro-animations, as they always have.
  const microDisclosureKey = [
    projectFolders
      ?.filter((folder) => folder.settled.open)
      .map((folder) => `${folder.group.projectKey}:${folder.settled.visibleCount}`)
      .toSorted()
      .join("\n") ?? "",
    lowestShelfExpanded,
  ].join("\0");
  const previousKeysRef = useRef({ disclosure: disclosureKey, micro: microDisclosureKey });
  return {
    /** Expanding an upper shelf or hiding the empty state shifts offsets even for stationary rows. */
    shelfLayoutKey,
    disclosureKey,
    microDisclosureKey,
    previousKeysRef,
  };
}

/** Call once per layout pass: what was disclosed since the last one. */
export function readBetterT3SidebarDisclosure(
  previousKeysRef: { current: { disclosure: string; micro: string } },
  disclosureKey: string,
  microDisclosureKey: string,
) {
  const previous = previousKeysRef.current;
  previousKeysRef.current = { disclosure: disclosureKey, micro: microDisclosureKey };
  const disclosed = previous.disclosure !== disclosureKey;
  // Collapsing a folder also closes its settled chats; the collapse decides.
  const microOnly = !disclosed && previous.micro !== microDisclosureKey;
  return { fold: disclosed || microOnly, microOnly };
}
