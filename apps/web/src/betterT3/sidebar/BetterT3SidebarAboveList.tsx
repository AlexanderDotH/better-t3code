import { SplitDetachTarget } from "../../components/chat/SplitDropTargets";
import type { useActiveRowReveal } from "../../components/sidebar/routeReveal";
import { SidebarAppsSection } from "../../components/sidebar/SidebarAppsSection";
import { SplitChatGroups } from "../../components/sidebar/SplitChatGroups";

/** What the fork lists above the thread list: saved apps and the split chat groups. */
export function BetterT3SidebarAboveList(props: {
  readonly searching: boolean;
  readonly scope: ReadonlySet<string> | null;
  readonly reveal: ReturnType<typeof useActiveRowReveal>;
}) {
  return (
    <>
      <SidebarAppsSection />
      <SplitDetachTarget />
      {!props.searching && <SplitChatGroups scope={props.scope} reveal={props.reveal} />}
    </>
  );
}
