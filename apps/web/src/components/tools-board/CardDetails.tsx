import {
  toolsBoardSetTarget,
  toolsBoardBlockMessage,
  type ToolsBoardAction,
  type ToolsBoardCard,
  type ToolsBoardTarget,
} from "@t3tools/client-runtime/tools-board";
import {
  mcpServerTransportSummary,
  supportsSkillSharing,
  type EnvironmentId,
} from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import { useState } from "react";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Switch } from "../ui/switch";
import { BoardRuntime } from "./BoardRuntime";
import type { Lane } from "./BoardLanes";

export function CardDetails({
  environmentId,
  card,
  lanes,
  canChange,
  busy,
  onEdit,
  onClose,
  onRemove,
  onMove,
  onToggle,
}: {
  environmentId: EnvironmentId;
  card: ToolsBoardCard;
  lanes: readonly Lane[];
  canChange: boolean;
  busy: boolean;
  onEdit: () => void;
  onClose: () => void;
  onRemove: () => void;
  onMove: (action: ToolsBoardAction) => void;
  onToggle: (enabled: boolean) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const [target, setTarget] = useState<ToolsBoardTarget>(card.target);
  const adopted = card.kind === "file" || card.kind === "legacy";
  const editable = card.kind === "server" || (card.kind === "skill" && !card.skill.readOnly);
  const disabled = busy || !canChange;
  const enabled =
    card.kind === "server"
      ? card.config.enabled
      : card.kind === "skill"
        ? card.skill.enabled
        : false;
  const removing = card.kind === "server" && target.length === 0;
  const action = toolsBoardSetTarget(card, target);
  const description =
    card.kind === "skill"
      ? card.skill.path
      : card.kind === "file"
        ? card.source.file
        : card.kind === "server"
          ? mcpServerTransportSummary(card.config.transport)
          : card.server.transport === "stdio"
            ? card.server.command
            : card.server.url;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogPopup className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{card.name}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="space-y-4">
            {card.kind === "file" ? (
              <>
                {card.server.transport ? (
                  <p className="break-all font-mono text-xs">
                    {mcpServerTransportSummary(card.server.transport)}
                  </p>
                ) : null}
                <p className="text-sm text-muted-foreground">
                  <T>T3 copies the settings and credentials. The original file stays unchanged.</T>
                </p>
                {card.server.dropped.length ? (
                  <p className="text-sm text-warning-foreground">{gt`Not imported: ${{ fields: card.server.dropped.join(", ") }}`}</p>
                ) : null}
              </>
            ) : null}
            {card.kind === "skill" ? (
              <p className="text-sm text-muted-foreground">{card.skill.description}</p>
            ) : null}
            {editable ? (
              <div className="flex items-center justify-between">
                <label className="flex items-center gap-2 text-sm">
                  <Switch checked={enabled} disabled={disabled} onCheckedChange={onToggle} />
                  <T>Enabled</T>
                </label>
                <Button size="sm" variant="outline" disabled={disabled} onClick={onEdit}>
                  <T>Edit</T>
                </Button>
              </div>
            ) : null}
            {card.blocked ? (
              <p className="text-sm text-muted-foreground">
                {toolsBoardBlockMessage(card.blocked, m)}
              </p>
            ) : (
              <>
                {adopted && card.targetName !== card.name ? (
                  <p className="text-sm">{gt`T3 will use the name ${{ name: card.targetName }}.`}</p>
                ) : null}
                <fieldset disabled={disabled} className="space-y-2 text-sm">
                  <legend className="font-medium">
                    <T>Providers</T>
                  </legend>
                  <label className="flex items-center gap-2">
                    <Checkbox
                      checked={target === "all"}
                      onCheckedChange={(checked) => setTarget(checked ? "all" : [])}
                    />
                    <T>All providers</T>
                  </label>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {lanes.map(({ id, provider, label }) => {
                      if (!provider) return null;
                      const supported =
                        card.kind !== "skill" || supportsSkillSharing(provider.driver);
                      return (
                        <label key={id} className="flex min-w-0 items-center gap-2">
                          <Checkbox
                            disabled={disabled || !supported}
                            checked={
                              supported &&
                              (target === "all" || target.includes(provider.instanceId))
                            }
                            onCheckedChange={(checked) => {
                              const current =
                                target === "all"
                                  ? lanes.flatMap((l) =>
                                      l.provider &&
                                      (card.kind !== "skill" ||
                                        supportsSkillSharing(l.provider.driver))
                                        ? [l.provider.instanceId]
                                        : [],
                                    )
                                  : target;
                              setTarget(
                                checked
                                  ? [...current, provider.instanceId]
                                  : current.filter((id) => id !== provider.instanceId),
                              );
                            }}
                          />
                          <span className="truncate">{label}</span>
                        </label>
                      );
                    })}
                  </div>
                  {card.kind === "skill" && target.length === 0 ? (
                    <p className="text-xs text-muted-foreground">
                      <T>Only in T3</T>
                    </p>
                  ) : null}
                  {action.kind === "blocked" && !removing ? (
                    <p role="alert" className="text-xs text-destructive">
                      {toolsBoardBlockMessage(action.reason, m)}
                    </p>
                  ) : null}
                </fieldset>
              </>
            )}
            {card.kind !== "skill"
              ? lanes.map(({ provider }) =>
                  provider &&
                  (card.target === "all" || card.target.includes(provider.instanceId)) ? (
                    <BoardRuntime
                      key={provider.instanceId}
                      environmentId={environmentId}
                      provider={provider}
                      serverName={card.name}
                      onManage={editable && canChange ? onEdit : onClose}
                    />
                  ) : null,
                )
              : null}
          </div>
        </DialogPanel>
        <DialogFooter>
          {editable || card.kind === "legacy" ? (
            <Button variant="ghost-destructive" disabled={disabled} onClick={onRemove}>
              <T>Remove</T>
            </Button>
          ) : null}
          <Button variant="outline" disabled={busy} onClick={onClose}>
            <T>Close</T>
          </Button>
          {!card.blocked ? (
            <Button
              variant={removing ? "destructive" : "default"}
              disabled={disabled || (action.kind === "blocked" && !removing)}
              onClick={() => (removing ? onRemove() : onMove(action))}
            >
              {removing ? gt`Remove server` : adopted ? gt`Add to T3` : gt`Save`}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
