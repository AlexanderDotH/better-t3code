import { extensionProjects } from "@t3tools/client-runtime/state/extensions";
import type {
  EnvironmentId,
  ExtensionPackage,
  ExtensionsCommand,
  ExtensionStatus,
} from "@t3tools/contracts";
import { useGT } from "gt-react-native";

import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { ListToggleRow } from "../../components/ui/ListToggleRow";
import { useProjects } from "../../state/entities";

/** One switch per project of the environment for an installed package. */
export function ExtensionProjects({
  environmentId,
  label,
  pkg,
  status,
  run,
  busy,
}: {
  environmentId: EnvironmentId;
  label: string;
  pkg: ExtensionPackage;
  status: ExtensionStatus | undefined;
  run: (input: ExtensionsCommand) => Promise<void>;
  busy: boolean;
}) {
  const gt = useGT();
  const rows = extensionProjects(useProjects(), environmentId, status);
  return (
    <>
      <Text className="font-t3-medium">{gt`Projects`}</Text>
      <Text className="text-sm text-foreground-muted">
        {rows.length
          ? gt`Turn it on for a project to use it in all current and future chats there, including scheduled ones.`
          : gt`No projects yet`}
      </Text>
      {rows.map(({ project, active }) => {
        const name = project.isScratch ? gt`No project` : project.title;
        const enable = () =>
          void run({ op: "activate", projectId: project.id, name: pkg.name, digest: pkg.digest });
        return (
          <ListToggleRow
            key={project.id}
            label={name}
            value={active}
            disabled={busy}
            onValueChange={(next) => {
              if (!next) {
                void run({ op: "deactivate", projectId: project.id, name: pkg.name });
                return;
              }
              if (status?.trusted) {
                enable();
                return;
              }
              Dialog.confirm({
                title: gt`Trust ${{ name: pkg.manifest.title }}?`,
                message: [
                  gt`This enables the extension in all current and future chats in “${{ project: name }}”, including scheduled ones.`,
                  [gt`Requested access`, ...pkg.manifest.permissions].join("\n"),
                  gt`This package can run programs, read files and change data with the full access of the server user on ${{ host: label }}. Only activate packages you trust.`,
                ].join("\n\n"),
                confirmText: gt`Trust and activate in this project`,
                onConfirm: enable,
              });
            }}
          />
        );
      })}
    </>
  );
}
