import { extensionProjects } from "@t3tools/client-runtime/state/extensions";
import type {
  EnvironmentId,
  ExtensionPackage,
  ExtensionStatus,
  ProjectId,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useState } from "react";
import { useProjects } from "~/state/entities";
import { Switch } from "../ui/switch";
import { ExtensionTrustDialog } from "./ExtensionTrustDialog";
import { useExtensionsCommand } from "./useExtensions";

/** One switch per project of the environment for an installed package. */
export function ExtensionProjects({
  environmentId,
  environment,
  pkg,
  status,
  disabled,
}: {
  environmentId: EnvironmentId;
  environment: string;
  pkg: ExtensionPackage;
  status: ExtensionStatus | undefined;
  disabled: boolean;
}) {
  const gt = useGT();
  const command = useExtensionsCommand(environmentId);
  const rows = extensionProjects(useProjects(), environmentId, status).map(
    ({ project, active }) => ({
      id: project.id,
      name: project.isScratch ? gt`No project` : project.title,
      path: project.workspaceRoot,
      active,
    }),
  );
  const [review, setReview] = useState<(typeof rows)[number] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const activate = async (projectId: ProjectId, enabled: boolean) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const reply = await command(
      {
        op: enabled ? "activate" : "deactivate",
        projectId,
        name: pkg.name,
        digest: pkg.digest,
      },
      review ? setError : undefined,
    );
    setBusy(false);
    if (reply) setReview(null);
  };
  return (
    <div>
      <h3 className="text-sm font-medium">{gt`Projects`}</h3>
      <p className="mb-2 text-sm text-muted-foreground">
        {rows.length
          ? gt`Turn it on for a project to use it in all current and future chats there, including scheduled ones.`
          : gt`No projects yet`}
      </p>
      <ul className="max-h-64 divide-y overflow-y-auto rounded-xl border empty:hidden">
        {rows.map((row) => (
          <li key={row.id} className="flex items-center gap-3 px-3 py-2 text-sm">
            <span className="min-w-0 flex-1">
              <span className="block truncate">{row.name}</span>
              <span className="block truncate text-xs text-muted-foreground">{row.path}</span>
            </span>
            <Switch
              size="sm"
              aria-label={row.name}
              checked={row.active}
              disabled={busy || disabled}
              onCheckedChange={(next) => {
                if (next && !status?.trusted) {
                  setError(null);
                  setReview(row);
                } else void activate(row.id, next);
              }}
            />
          </li>
        ))}
      </ul>
      {review && (
        <ExtensionTrustDialog
          pkg={pkg}
          environment={environment}
          project={review.name}
          busy={busy}
          error={error}
          close={() => setReview(null)}
          confirm={() => void activate(review.id, true)}
        />
      )}
    </div>
  );
}
