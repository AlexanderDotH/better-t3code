import { useAtomValue } from "@effect/atom-react";
import type { AgentAppExport, EnvironmentId } from "@t3tools/contracts";
import { agentAppModelNames } from "@t3tools/shared/agentUiTools";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, Var } from "gt-react";
import { BotIcon, ImportIcon } from "lucide-react";
import { useId, useRef, useState } from "react";

import { agentAppImportTargetsAtom } from "../../state/agentApps";
import { useEnvironments, usePrimaryEnvironmentId } from "../../state/environments";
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
import { NativeSelect } from "../ui/select";
import { toastManager } from "../ui/toast";
import { importAgentApp, uploadAgentAppArchive } from "./agentAppUpload";
import {
  AgentAppCredentialList,
  AgentAppHostList,
  AgentAppPermissionList,
} from "./AgentAppPermissions";
import { readExportedAgentApp } from "./agentApps.logic";

interface PickedApp {
  readonly file: File;
  readonly app: AgentAppExport;
}

/** Sets up an app somebody exported, with the data in the same file. */
export function AgentAppImport() {
  const gt = useGT();
  const input = useRef<HTMLInputElement>(null);
  const [picked, setPicked] = useState<PickedApp | null>(null);
  const running = useRef<AbortController | null>(null);
  const targets = useAtomValue(agentAppImportTargetsAtom);
  if (targets.length === 0) return null;

  const close = () => {
    running.current?.abort();
    setPicked(null);
  };

  const pick = async (file: File) => {
    const app = await readExportedAgentApp(file).catch(() => "unreadable" as const);
    if (app !== "newer" && app !== "unreadable") return setPicked({ file, app });
    toastManager.add({
      type: "error",
      title: gt`Could not import ${{ name: file.name }}`,
      description:
        app === "newer"
          ? gt`A newer version of T3 Code exported this app. Update T3 Code first.`
          : gt`This file holds no app. Choose the ZIP file as the app exported it, not packed again.`,
    });
  };
  return (
    <>
      <input
        ref={input}
        type="file"
        accept=".zip,application/zip"
        aria-hidden
        tabIndex={-1}
        className="hidden"
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file) void pick(file);
        }}
      />
      <Button size="sm" variant="outline" onClick={() => input.current?.click()}>
        <ImportIcon />
        {gt`Import app`}
      </Button>
      <Dialog open={picked !== null} onOpenChange={(open) => (open ? null : close())}>
        {picked ? (
          <AgentAppImportPopup
            picked={picked}
            targets={targets}
            onStart={(controller) => {
              running.current = controller;
            }}
            onDone={() => setPicked(null)}
          />
        ) : null}
      </Dialog>
    </>
  );
}

function AgentAppImportPopup({
  picked: { file, app },
  targets,
  onStart,
  onDone,
}: {
  readonly picked: PickedApp;
  readonly targets: ReadonlyArray<EnvironmentId>;
  /** Aborting the controller cancels the import and removes what it made so far. */
  readonly onStart: (controller: AbortController) => void;
  readonly onDone: () => void;
}) {
  const gt = useGT();
  const id = useId();
  const navigate = useNavigate();
  const { environments } = useEnvironments();
  const primary = usePrimaryEnvironmentId();
  const [chosen, setChosen] = useState<string | null>(null);
  /** How much of the file is uploaded; null while no import runs. */
  const [percent, setPercent] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const environmentId =
    targets.find((target) => target === chosen) ??
    targets.find((target) => target === primary) ??
    targets[0]!;
  const labelOf = (target: EnvironmentId) =>
    environments.find((environment) => environment.environmentId === target)?.label || target;

  const { archive, files, records } = app.contents;

  const submit = async () => {
    const controller = new AbortController();
    onStart(controller);
    setPercent(0);
    setError(null);
    const { signal } = controller;
    const result = await importAgentApp({
      environmentId,
      app,
      file,
      signal,
      onProgress: setPercent,
    });
    if (signal.aborted) return;
    setPercent(null);
    if ("failure" in result) {
      setError(result.failure);
      return;
    }
    const { appId } = result;
    onDone();
    void navigate({ to: "/apps/$environmentId/$appId", params: { environmentId, appId } });
    if (archive) void uploadAgentAppArchive(environmentId, appId, file);
  };

  return (
    <DialogPopup>
      <DialogHeader>
        <DialogTitle>
          <T>
            Import <Var>{app.name}</Var>?
          </T>
        </DialogTitle>
        <DialogDescription>
          {app.description || gt`An app somebody exported from T3 Code.`}
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <p className="text-sm">
          <T>
            You get a copy of the app with everything in this file. Only import files from people
            you trust.
          </T>
        </p>
        {archive ? (
          <p className="text-sm">
            <T>What is not analyzed yet goes out only after you confirm it in the app.</T>
          </p>
        ) : null}
        {records + files > 0 ? (
          <ul className="text-muted-foreground text-sm">
            {records > 0 ? <li>{gt`Stored entries: ${{ count: records }}`}</li> : null}
            {files > 0 ? <li>{gt`Files: ${{ count: files }}`}</li> : null}
          </ul>
        ) : null}
        {app.permissions.length > 0 ? (
          <AgentAppPermissionList
            permissions={app.permissions}
            added={[]}
            models={agentAppModelNames(app.document)}
          />
        ) : null}
        {app.hosts.length > 0 ? <AgentAppHostList hosts={app.hosts} /> : null}
        {app.agents ? (
          <p className="flex w-full items-start gap-1.5 rounded-md border border-warning/40 px-2 py-1.5 text-xs">
            <BotIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" />
            <T>May run background jobs with web search. Choose the project in Manage.</T>
          </p>
        ) : null}
        {app.credentials.length > 0 ? (
          <AgentAppCredentialList credentials={app.credentials} />
        ) : null}
        {targets.length > 1 ? (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-environment`}>{gt`Environment`}</Label>
            <NativeSelect
              id={`${id}-environment`}
              value={environmentId}
              disabled={percent !== null}
              onChange={(event) => setChosen(event.currentTarget.value)}
            >
              {targets.map((target) => (
                <option key={target} value={target}>
                  {labelOf(target)}
                </option>
              ))}
            </NativeSelect>
          </div>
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
        <Button disabled={percent !== null} onClick={() => void submit()}>
          {percent === null
            ? gt({ context: "verb, takes over an exported app" })`Import`
            : percent > 0 && percent < 100
              ? gt`Importing… ${{ percent }}%`
              : gt`Importing…`}
        </Button>
      </DialogFooter>
    </DialogPopup>
  );
}
