import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { AgentAppSummary, EnvironmentId } from "@t3tools/contracts";
import { T, useGT, useMessages, Var } from "gt-react";
import { useEffect, useId, useState } from "react";

import { formatBytes } from "../../lib/formatBytes";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { agentAppsEnvironment } from "../../state/agentApps";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Label } from "../ui/label";
import { Switch } from "../ui/switch";
import { exportAgentApp } from "./agentAppUpload";
import { agentAppErrorText } from "./agentApps.logic";

interface Extras {
  readonly records: number;
  readonly files: number;
  readonly fileBytes: number;
}

function IncludeSwitch({
  label,
  detail,
  checked,
  onChange,
}: {
  readonly label: string;
  readonly detail: string;
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex items-start gap-2">
      <Switch
        id={id}
        aria-describedby={`${id}-detail`}
        checked={checked}
        onCheckedChange={onChange}
      />
      <span className="flex flex-col gap-0.5">
        <Label htmlFor={id}>{label}</Label>
        <span id={`${id}-detail`} className="text-muted-foreground text-xs">
          {detail}
        </span>
      </span>
    </div>
  );
}

function ExportForm({
  environmentId,
  app,
  onDone,
}: {
  readonly environmentId: EnvironmentId;
  readonly app: AgentAppSummary;
  readonly onDone: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const appId = app.id;
  const [extras, setExtras] = useState<Extras | null>(null);
  const [records, setRecords] = useState(false);
  const [files, setFiles] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads what the app has stored from the environment when the dialog opens
  useEffect(() => {
    let current = true;
    const target = { environmentId, input: { id: appId } };
    const options = { reportFailure: false };
    void Promise.all([
      runAtomCommand(appAtomRegistry, agentAppsEnvironment.dataInfo, target, options),
      runAtomCommand(appAtomRegistry, agentAppsEnvironment.listFiles, target, options),
    ]).then(([info, listed]) => {
      if (!current) return;
      const failed = [info, listed].find((result) => result._tag === "Failure");
      if (failed?._tag === "Failure") setError(agentAppErrorText(squashAtomCommandFailure(failed)));
      const found = listed._tag === "Success" ? listed.value.files : [];
      const collections = info._tag === "Success" ? info.value.collections : [];
      setExtras({
        records: collections.reduce((sum, { count }) => sum + count, 0),
        files: found.length,
        fileBytes: found.reduce((sum, { sizeBytes }) => sum + sizeBytes, 0),
      });
    });
    return () => {
      current = false;
    };
  }, [environmentId, appId]);

  const submit = async () => {
    setBusy(true);
    const failure = await exportAgentApp(environmentId, appId, { records, files }, m);
    setBusy(false);
    if (failure === null) onDone();
    else setError(failure);
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>
          <T>
            Export “<Var>{app.name}</Var>”
          </T>
        </DialogTitle>
        <DialogDescription>
          <T>
            Saves the app as a ZIP file. To use it on another computer, open Apps there and choose
            Import app.
          </T>
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        {extras !== null && extras.records > 0 ? (
          <IncludeSwitch
            label={gt`Include stored entries`}
            detail={gt`Entries: ${{ count: extras.records }}`}
            checked={records}
            onChange={setRecords}
          />
        ) : null}
        {extras !== null && extras.files > 0 ? (
          <IncludeSwitch
            label={gt`Include files`}
            detail={gt`Files: ${{ count: extras.files }}, ${{ size: formatBytes(extras.fileBytes) }}`}
            checked={files}
            onChange={setFiles}
          />
        ) : null}
        {records || files ? (
          <p className="text-sm">
            <T>The ZIP file is not encrypted. Anyone who has it can read what you include here.</T>
          </p>
        ) : null}
        {app.permissions.includes("archive") ? (
          <p className="text-muted-foreground text-sm">
            <T>Imported chats are not part of this file. Export them inside the app.</T>
          </p>
        ) : null}
        {app.credentials.length > 0 ? (
          <p className="text-muted-foreground text-sm">
            <T>Your credentials are never exported.</T>
          </p>
        ) : null}
        {error ? (
          <p role="alert" className="text-destructive-foreground text-sm">
            {error}
          </p>
        ) : null}
      </DialogPanel>
      <DialogFooter>
        <DialogClose render={<Button variant="outline" />}>
          <T>Cancel</T>
        </DialogClose>
        <Button disabled={busy || extras === null} onClick={() => void submit()}>
          {gt({ context: "verb, saves an app as a ZIP file" })`Export`}
        </Button>
      </DialogFooter>
    </>
  );
}

/** Saves an app as a ZIP file, with its stored entries and files when the user includes them. */
export function AgentAppExportDialog({
  environmentId,
  app,
  open,
  onOpenChange,
}: {
  readonly environmentId: EnvironmentId;
  readonly app: AgentAppSummary;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup>
        <ExportForm environmentId={environmentId} app={app} onDone={() => onOpenChange(false)} />
      </DialogPopup>
    </Dialog>
  );
}
