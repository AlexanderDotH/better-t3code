import { fetchAgentSummary } from "@t3tools/client-runtime/state/subagent-display";
import type { RuntimeSubagent } from "@t3tools/client-runtime/state/subagentRuntime";
import { msg, useMessages } from "gt-react";
import { SearchIcon } from "lucide-react";
import { Dialog, DialogDescription, DialogHeader, DialogPopup, DialogTitle } from "../ui/dialog";
import { AgentElapsed } from "./AgentElapsed";
import { threadRelationshipStatusLabel } from "./ThreadRelationshipIcon";

export function FetchAgentDialog({
  agent,
  title,
  status,
  onClose,
}: {
  title: string;
  status: string | null;
  agent:
    | Pick<RuntimeSubagent, "status" | "startedAt" | "completedAt" | "progress" | "result">
    | undefined;
  onClose: () => void;
}) {
  const m = useMessages();
  const summary = agent && fetchAgentSummary(agent);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogPopup className="max-w-md overflow-y-auto" data-fetch-agent-summary="">
        <DialogHeader>
          <div className="flex items-center gap-2 pe-8 text-xs text-muted-foreground">
            <SearchIcon aria-hidden className="size-3.5" />
            <span>{m(msg({ context: "subagent kind" })`Fetch`)}</span>
            <span aria-hidden>·</span>
            <span role="status" className={status === "failed" ? "text-destructive" : undefined}>
              {threadRelationshipStatusLabel(status, m)}
            </span>
            <span className="tabular-nums">{agent && <AgentElapsed agent={agent} />}</span>
          </div>
          <DialogTitle size="sm">{title.replace(/^Fetch:\s*/, "")}</DialogTitle>
          {summary && (
            <DialogDescription className="wrap-anywhere whitespace-pre-line">
              {summary}
            </DialogDescription>
          )}
        </DialogHeader>
      </DialogPopup>
    </Dialog>
  );
}
