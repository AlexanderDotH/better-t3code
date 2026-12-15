import type { ExtensionPackage } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Spinner } from "../ui/spinner";
import { ExtensionInfo } from "./ExtensionInfo";

export function ExtensionTrustDialog({
  pkg,
  environment,
  project,
  busy,
  error,
  close,
  confirm,
}: {
  pkg: ExtensionPackage;
  environment: string;
  /** The project to enable it in, or null for a single chat. */
  project: string | null;
  busy: boolean;
  error: string | null;
  close: () => void;
  confirm: () => void;
}) {
  const gt = useGT();
  return (
    <Dialog
      open
      onOpenChange={(value) => {
        if (!busy && !value) close();
      }}
    >
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>{gt`Trust ${{ name: pkg.manifest.title }}?`}</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          {project !== null && (
            <p className="text-sm wrap-anywhere">{gt`This enables the extension in all current and future chats in “${{ project }}”, including scheduled ones.`}</p>
          )}
          <ExtensionInfo
            pkg={pkg}
            environment={environment}
            trust
            projectScoped={project !== null}
          />
        </DialogPanel>
        <DialogFooter>
          {error && (
            <p role="alert" className="w-full text-sm wrap-anywhere text-destructive-foreground">
              {error}
            </p>
          )}
          <Button variant="outline" disabled={busy} onClick={close}>{gt`Cancel`}</Button>
          <Button disabled={busy} aria-busy={busy} onClick={confirm}>
            {busy ? (
              <>
                <Spinner aria-hidden />
                {gt`Enabling…`}
              </>
            ) : project !== null ? (
              gt`Trust and enable in this project`
            ) : (
              gt`Trust and enable in this chat`
            )}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
