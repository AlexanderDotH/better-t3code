import type { ReactNode } from "react";

import type { GitWorkspaceDeckChatControls } from "../../components/git-workbench/GitWorkspaceDeckController.contracts";
import {
  ChatWorkspaceDeckController,
  type ChatWorkspaceDeckControllerProps,
} from "../../components/workspace-deck/ChatWorkspaceDeckController";

type BetterT3ComposerFrameProps = Omit<ChatWorkspaceDeckControllerProps, "renderChat"> & {
  /** A panel's chat has no deck: its composer card stands alone. */
  readonly embedded: boolean;
  /** The composer card, drawn for the deck it sits in. */
  readonly children: (controls: GitWorkspaceDeckChatControls) => ReactNode;
};

/** Puts the composer card into the workspace card deck, which owns the other cards and the drawer. */
export function BetterT3ComposerFrame({ embedded, children, ...deck }: BetterT3ComposerFrameProps) {
  return embedded ? (
    children({ deckEnabled: false, gitAvailable: false })
  ) : (
    <ChatWorkspaceDeckController {...deck} renderChat={children} />
  );
}
