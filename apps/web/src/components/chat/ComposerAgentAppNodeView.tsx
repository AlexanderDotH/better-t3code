import { NodeViewWrapper, type NodeViewProps } from "@tiptap/react";
import { useGT } from "gt-react";
import { XIcon } from "lucide-react";

import { readComposerAgentApp } from "~/composer-rich-text-doc";

import { AgentAppPreviewCard } from "../agent-apps/AgentAppPreviewCard";
import { Button } from "../ui/button";

export function ComposerAgentAppNodeView({ node, editor, deleteNode }: NodeViewProps) {
  const gt = useGT();
  const app = readComposerAgentApp(String(node.attrs.source));
  if (app === null) return <NodeViewWrapper />;
  return (
    <NodeViewWrapper className="my-2 w-fit max-w-full rounded-xl">
      <AgentAppPreviewCard
        app={app}
        action={
          editor.isEditable ? (
            <Button
              type="button"
              variant="ghost-muted"
              size="icon-xs"
              aria-label={gt`Remove ${{ name: app.name }}`}
              onClick={() => {
                deleteNode();
                editor.commands.focus();
              }}
            >
              <XIcon />
            </Button>
          ) : null
        }
      />
    </NodeViewWrapper>
  );
}
