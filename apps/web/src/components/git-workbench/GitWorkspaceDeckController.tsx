import ThreadGitActionsControl, { GitActionsControl } from "../GitActionsControl";
import type { GitWorkspaceDeckControllerProps } from "./GitWorkspaceDeckController.model";
import { useGitWorkspaceDeckController } from "./GitWorkspaceDeckController.orchestration";
import { GitWorkspaceDeckPresentation } from "./GitWorkspaceDeckController.presentation";

export {
  type GitDeckAvailabilityInput,
  type GitRepositoryInsightsVisibilityInput,
  type GitWorkbenchDataVisibilityInput,
  type GitWorkspaceDeckChatControls,
  type GitWorkspaceDeckControllerProps,
  type GitWorkspaceDeckGitPeekControls,
} from "./GitWorkspaceDeckController.model";

export function ChatWorkspaceDeckController(props: GitWorkspaceDeckControllerProps) {
  const presentation = useGitWorkspaceDeckController(props);
  const checkout =
    presentation.gitAvailable &&
    props.threadCheckoutCwd !== undefined &&
    props.cwd &&
    props.threadId
      ? {
          cwd: props.cwd,
          threadRef: { environmentId: props.environmentId, threadId: props.threadId },
        }
      : null;
  return (
    <>
      {checkout === null ? null : checkout.cwd === props.threadCheckoutCwd ? (
        <ThreadGitActionsControl
          acceptWorkbenchRequests
          showActions={false}
          showChanges={false}
          gitCwd={checkout.cwd}
          name={checkout.cwd}
          activeThreadRef={checkout.threadRef}
        />
      ) : (
        <GitActionsControl
          acceptWorkbenchRequests
          showActions={false}
          showChanges={false}
          target={{ key: checkout.cwd, cwd: checkout.cwd, name: checkout.cwd }}
          threadRef={checkout.threadRef}
          owner={{
            ...(props.isServerThread !== false ? { threadId: checkout.threadRef.threadId } : {}),
            ...(props.projectId ? { projectId: props.projectId } : {}),
          }}
        />
      )}
      <GitWorkspaceDeckPresentation {...presentation} />
    </>
  );
}
