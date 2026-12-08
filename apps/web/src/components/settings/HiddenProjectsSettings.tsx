import { setProjectsHidden, useProjectsByVisibility } from "../../hooks/useHiddenProjects";
import { useInterfaceTranslator } from "../../hooks/useInterfaceTranslator";
import { useSidebarProjectGroups } from "../../hooks/useSidebarProjectGroups";
import { projectGroupsSpanEnvironments } from "../../sidebarProjectGrouping";
import { ProjectFavicon } from "../ProjectFavicon";
import { Button } from "../ui/button";
import { SettingsRow } from "./settingsLayout";
import { searchableSetting } from "./settingsSearch";

/** Every project this device's sidebar hides, each with a button that shows it again. */
export function HiddenProjectsSettings() {
  const translate = useInterfaceTranslator().message;
  const { hidden } = useProjectsByVisibility();
  const groups = useSidebarProjectGroups(hidden).toSorted((left, right) =>
    left.displayName.localeCompare(right.displayName),
  );
  const showEnvironments = projectGroupsSpanEnvironments(groups);

  return (
    <SettingsRow
      {...searchableSetting("hidden-projects")}
      title={translate("sidebar.project.hiddenList")}
      description={translate(
        groups.length === 0
          ? "sidebar.project.hiddenListEmpty"
          : "sidebar.project.hiddenListDescription",
      )}
    >
      {groups.length > 0 ? (
        <ul
          aria-label={translate("sidebar.project.hiddenList")}
          className="flex flex-col gap-3 pt-1 pb-2"
        >
          {groups.map((group) => (
            <li key={group.projectKey} className="flex min-w-0 items-center gap-3">
              <ProjectFavicon project={group} className="size-4 shrink-0" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-foreground">{group.displayName}</p>
                <p className="truncate text-xs text-muted-foreground">
                  {[
                    ...(showEnvironments
                      ? new Set(group.memberProjects.flatMap((it) => it.environmentLabel ?? []))
                      : []),
                    group.workspaceRoot,
                  ].join(" · ")}
                </p>
              </div>
              <Button
                size="sm"
                variant="outline"
                aria-label={translate("sidebar.project.showNamed", { project: group.displayName })}
                onClick={() => setProjectsHidden(group.memberProjectRefs, false)}
              >
                {translate("sidebar.project.show")}
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
    </SettingsRow>
  );
}
