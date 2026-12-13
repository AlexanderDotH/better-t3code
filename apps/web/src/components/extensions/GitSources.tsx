import type { GitExtensionSource, GitExtensionSourceInput } from "@t3tools/contracts";
import { useGT } from "gt-react";
import {
  GitBranchIcon,
  PencilIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
  RefreshCwIcon,
  Trash2Icon,
} from "lucide-react";
import { useState } from "react";
import { requestConfirmDialog } from "~/confirmDialog";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogPopup,
  DialogHeader,
  DialogTitle,
  DialogPanel,
  DialogFooter,
  DialogClose,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Switch } from "../ui/switch";
import type { useExtensionsCommand } from "./useExtensions";

type Run = ReturnType<typeof useExtensionsCommand>;

function config(source: GitExtensionSource): GitExtensionSourceInput {
  const { id, label, url, branch, directory, autoSync, paused } = source;
  return {
    id,
    label,
    url,
    autoSync,
    paused,
    ...(branch ? { branch } : {}),
    ...(directory ? { directory } : {}),
  };
}

function SourceDialog({
  source,
  run,
  close,
}: {
  source: GitExtensionSourceInput;
  run: Run;
  close: () => void;
}) {
  const gt = useGT();
  const [label, setLabel] = useState(source.label);
  const [url, setUrl] = useState(source.url);
  const [branch, setBranch] = useState(source.branch ?? "");
  const [directory, setDirectory] = useState(source.directory ?? "");
  const [autoSync, setAutoSync] = useState(source.autoSync);
  const [pending, setPending] = useState(false);
  const [tested, setTested] = useState<{ target: string; commit: string } | null>(null);
  const gitSource: GitExtensionSourceInput = {
    ...(source.id ? { id: source.id } : {}),
    label: label.trim(),
    url: url.trim(),
    autoSync,
    paused: source.paused,
    ...(branch.trim() ? { branch: branch.trim() } : {}),
    ...(directory.trim() ? { directory: directory.trim() } : {}),
  };
  const target = JSON.stringify(gitSource);
  const disabled = pending || !gitSource.label || !gitSource.url;
  const submit = async (op: "gitSave" | "gitTest") => {
    if (disabled) return;
    setPending(true);
    setTested(null);
    const result = await run({ op, gitSource });
    setPending(false);
    if (!result) return;
    if (op === "gitSave") close();
    else if (typeof result.result === "string") setTested({ target, commit: result.result });
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) close();
      }}
    >
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>{source.id ? gt`Edit Git repository` : gt`Add Git repository`}</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <form
            id="git-extension-source"
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              void submit("gitSave");
            }}
          >
            <div className="grid gap-1.5">
              <Label htmlFor="git-extension-label">{gt`Display name`}</Label>
              <Input
                id="git-extension-label"
                required
                maxLength={512}
                value={label}
                onValueChange={setLabel}
                disabled={pending}
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="git-extension-url">{gt`Git URL`}</Label>
              <Input
                id="git-extension-url"
                required
                maxLength={2048}
                value={url}
                onValueChange={setUrl}
                disabled={pending}
                placeholder="git@example.com:team/extensions.git"
                font="mono"
                autoComplete="off"
                spellCheck={false}
              />
              <p className="text-xs text-muted-foreground">{gt`Uses the server’s Git credentials. Enter an SSH or HTTPS URL without a password or token.`}</p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="grid gap-1.5">
                <Label htmlFor="git-extension-branch">{gt`Branch`}</Label>
                <Input
                  id="git-extension-branch"
                  font="mono"
                  value={branch}
                  onValueChange={setBranch}
                  disabled={pending}
                  maxLength={512}
                  placeholder={gt`Default branch`}
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="git-extension-directory">{gt`Subdirectory`}</Label>
                <Input
                  id="git-extension-directory"
                  font="mono"
                  value={directory}
                  onValueChange={setDirectory}
                  disabled={pending}
                  maxLength={512}
                  placeholder={gt`Repository root`}
                />
              </div>
            </div>
            <Label>
              <Switch checked={autoSync} onCheckedChange={setAutoSync} disabled={pending} />
              {gt`Check for updates every hour`}
            </Label>
            {tested?.target === target && (
              <p role="status" className="text-sm text-success-foreground">
                {gt`Connected`} · <code>{tested.commit.slice(0, 12)}</code>
              </p>
            )}
          </form>
        </DialogPanel>
        <DialogFooter>
          <Button
            variant="outline"
            disabled={disabled}
            onClick={() => void submit("gitTest")}
          >{gt`Test connection`}</Button>
          <DialogClose
            render={<Button disabled={pending} variant="outline" />}
          >{gt`Cancel`}</DialogClose>
          <Button type="submit" form="git-extension-source" disabled={disabled}>
            {source.id ? gt`Save` : gt`Add repository`}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

function SourceRow({
  source,
  edit,
  run,
}: {
  source: GitExtensionSource;
  edit: () => void;
  run: Run;
}) {
  const gt = useGT();
  const [pending, setPending] = useState(false);
  const disabled = source.syncing || pending;
  const act = async (op: "gitRemove" | "gitSync" | "gitSave") => {
    if (
      op === "gitRemove" &&
      !(await requestConfirmDialog(
        gt`Remove ${{ name: source.label }}? Installed extensions will stay on this server.`,
        { variant: "destructive" },
      ))
    )
      return;
    setPending(true);
    await run(
      op === "gitSave"
        ? { op, gitSource: { ...config(source), paused: !source.paused } }
        : { op, gitId: source.id },
    );
    setPending(false);
  };
  const pause = source.paused ? gt`Resume` : gt`Pause`;
  return (
    <li className="flex flex-wrap items-start gap-3 p-4">
      <GitBranchIcon aria-hidden className="mt-1 size-4 text-icon-muted" />
      <div className="min-w-0 flex-1 basis-52 space-y-1">
        <div className="flex flex-wrap items-center gap-2 text-sm font-medium">
          <span className="wrap-anywhere">{source.label}</span>
          <Badge
            variant={
              source.error
                ? "warning"
                : source.paused || source.syncing || !source.commit
                  ? "secondary"
                  : "success"
            }
          >
            {source.syncing
              ? gt`Syncing…`
              : source.paused
                ? gt`Paused`
                : source.error
                  ? source.commit
                    ? gt`Cached`
                    : gt`Error`
                  : source.commit
                    ? gt`Connected`
                    : gt`Not synced`}
          </Badge>
          <Badge variant="outline">{source.count}</Badge>
        </div>
        <p className="text-xs wrap-anywhere text-muted-foreground">
          {[source.url, source.branch, source.directory].filter(Boolean).join(" · ")}
        </p>
        <div className="flex flex-wrap gap-x-2 gap-y-1 text-xs text-muted-foreground">
          {source.commit && <code aria-label={source.commit}>{source.commit.slice(0, 12)}</code>}
          {source.lastSync && (
            <time dateTime={source.lastSync}>{new Date(source.lastSync).toLocaleString()}</time>
          )}
          {source.autoSync && !source.paused && <span>{gt`Hourly`}</span>}
        </div>
        {source.error && (
          <p className="text-xs wrap-anywhere text-warning-foreground" role="alert">
            {source.error}
          </p>
        )}
        {!!source.warnings.length && (
          <details className="text-xs text-muted-foreground">
            <summary className="cursor-pointer">
              {gt`Warnings`} ({source.warnings.length})
            </summary>
            <p className="whitespace-pre-wrap wrap-anywhere">{source.warnings.join("\n")}</p>
          </details>
        )}
      </div>
      <div className="flex items-center gap-1">
        <Button
          size="sm"
          variant="outline"
          disabled={disabled || source.paused}
          onClick={() => void act("gitSync")}
        >
          <RefreshCwIcon />
          {gt`Sync`}
        </Button>
        <Button
          size="icon-sm"
          variant="ghost-muted"
          disabled={disabled}
          title={pause}
          aria-label={pause}
          onClick={() => void act("gitSave")}
        >
          {source.paused ? <PlayIcon /> : <PauseIcon />}
        </Button>
        <Button
          size="icon-sm"
          variant="ghost-muted"
          disabled={disabled}
          title={gt`Edit`}
          aria-label={gt`Edit`}
          onClick={edit}
        >
          <PencilIcon />
        </Button>
        <Button
          size="icon-sm"
          variant="ghost-destructive"
          disabled={disabled}
          title={gt`Remove`}
          aria-label={gt`Remove`}
          onClick={() => void act("gitRemove")}
        >
          <Trash2Icon />
        </Button>
      </div>
    </li>
  );
}

export function GitSources({ sources, run }: { sources: readonly GitExtensionSource[]; run: Run }) {
  const gt = useGT();
  const [editing, setEditing] = useState<GitExtensionSourceInput | null>(null);
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="font-medium">{gt`Git repositories`}</h3>
        <Button
          size="sm"
          variant="outline"
          onClick={() => setEditing({ label: "", url: "", autoSync: true, paused: false })}
        >
          <PlusIcon />
          {gt`Add Git repository`}
        </Button>
      </div>
      {sources.length > 0 && (
        <ul className="divide-y rounded-xl border">
          {sources.map((source) => (
            <SourceRow
              key={source.id}
              source={source}
              edit={() => setEditing(config(source))}
              run={run}
            />
          ))}
        </ul>
      )}
      {editing && <SourceDialog source={editing} run={run} close={() => setEditing(null)} />}
    </section>
  );
}
