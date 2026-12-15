import { useAtomValue } from "@effect/atom-react";
import {
  extensionProjects,
  extensionSwitchProject,
} from "@t3tools/client-runtime/state/extensions";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import type {
  EnvironmentId,
  ExtensionPackage,
  ExtensionStatus,
  ScopedThreadRef,
} from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { msg } from "gt-i18n";

import { type MessageResolver, useMessages } from "../../i18n/messages.ts";
import { environmentProjects, environmentThreadShells } from "../../state/threads.ts";
import { GroupedSection } from "../../ui/Grouped.tsx";
import { confirmAction } from "../../ui/uikit.ts";
import { Note, ToggleRow } from "../settings/controls.tsx";
import { packageSource } from "./CatalogFilters.tsx";
import type { Run } from "./GitSources.tsx";

const NO_SHELL = Atom.make<EnvironmentThreadShell | null>(null);
const NO_PROJECT = Atom.make<EnvironmentProject | null>(null);

/** What a switch in this chat covers; null where it covers only the chat, or with no chat. */
export function useExtensionProject(thread: ScopedThreadRef | undefined, projectScoped: boolean) {
  const m = useMessages();
  const shell = useAtomValue(
    thread ? environmentThreadShells.quietThreadShellAtom(thread) : NO_SHELL,
  );
  const ref = extensionSwitchProject(projectScoped, shell);
  const project = useAtomValue(ref ? environmentProjects.projectAtom(ref) : NO_PROJECT);
  return (
    ref && {
      id: ref.projectId,
      name: project?.isScratch ? m(msg("No project")) : (project?.title ?? ref.projectId),
    }
  );
}

/** Asks before a package may run; `project` names the project it then runs in. */
export function confirmActivation(
  m: MessageResolver,
  pkg: ExtensionPackage,
  label: string,
  project: string | undefined,
) {
  return confirmAction({
    title:
      project === undefined
        ? m(msg("Activate in this chat?"))
        : m(msg("Activate in this project?")),
    message: [
      project === undefined
        ? undefined
        : m(
            msg`This enables the extension in all current and future chats in “${{ project }}”, including scheduled ones.`,
          ),
      pkg.name + "@" + pkg.version,
      packageSource(pkg),
      pkg.git?.url,
      pkg.publisher,
      pkg.digest,
      ...pkg.manifest.permissions,
      m(
        msg`This package can run code with the full system permissions of the server user on ${{ label }}. Only activate packages you trust.`,
      ),
    ]
      .filter(Boolean)
      .join("\n"),
    actionTitle: m(msg("Activate")),
  });
}

/** One switch per project of the environment for an installed package. */
export function ExtensionProjects(props: {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly pkg: ExtensionPackage;
  readonly status: ExtensionStatus | undefined;
  readonly run: Run;
  readonly working: boolean;
}) {
  const m = useMessages();
  const { pkg, status, run } = props;
  const projects = useAtomValue(environmentProjects.projectsAtom);
  const rows = extensionProjects(projects, props.environmentId, status);
  if (!rows.length) return <Note>{m(msg("No projects yet"))}</Note>;
  return (
    <GroupedSection
      title={m(msg("Projects"))}
      footer={m(
        msg(
          "Turn it on for a project to use it in all current and future chats there, including scheduled ones.",
        ),
      )}
    >
      {rows.map(({ project, active }) => {
        const name = project.isScratch ? m(msg("No project")) : project.title;
        return (
          <ToggleRow
            key={project.id}
            title={name}
            value={active}
            disabled={props.working}
            onChange={async (next) => {
              if (next && !status?.trusted && !(await confirmActivation(m, pkg, props.label, name)))
                return;
              await run({
                op: next ? "activate" : "deactivate",
                projectId: project.id,
                name: pkg.name,
                digest: pkg.digest,
              });
            }}
          />
        );
      })}
    </GroupedSection>
  );
}
