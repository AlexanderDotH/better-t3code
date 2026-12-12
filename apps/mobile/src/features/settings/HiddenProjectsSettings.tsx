import { AppText as Text } from "../../components/ui/AppText";
import { ListActionRow as SettingsActionRow } from "../../components/ui/ListActionRow";
import { useMobileInterfaceTranslator } from "../../localization/useMobileInterfaceTranslator";
import { useProjects } from "../../state/entities";
import { useProjectsByVisibility, useSetProjectsHidden } from "../../state/hidden-projects";
import { useMobileProjectGroupingSettings } from "../../state/project-grouping";
import { buildHomeProjectScopes } from "../home/homeThreadList";
import { SettingsSection } from "./components/SettingsSection";

/** Every project this device's thread list hides; tapping one shows it again. */
export function HiddenProjectsSettings() {
  const translator = useMobileInterfaceTranslator();
  const { hidden } = useProjectsByVisibility(useProjects());
  const setProjectsHidden = useSetProjectsHidden();
  const groupingSettings = useMobileProjectGroupingSettings();
  const scopes = [
    ...buildHomeProjectScopes({
      projects: hidden,
      environmentId: null,
      projectGroupingMode: groupingSettings.sidebarProjectGroupingMode,
      projectGroupingOverrides: groupingSettings.sidebarProjectGroupingOverrides,
    }),
  ].sort((left, right) => left.title.localeCompare(right.title));

  return (
    <SettingsSection
      card
      title={translator.message("sidebar.project.hiddenList")}
      footer={scopes.length > 0 ? translator.message("mobile.projects.hiddenFooter") : undefined}
    >
      {scopes.length === 0 ? (
        <Text className="p-4 text-sm text-foreground-muted">
          {translator.message("mobile.projects.hiddenEmpty")}
        </Text>
      ) : (
        scopes.map((scope) => (
          <SettingsActionRow
            key={scope.key}
            icon="eye"
            label={scope.title}
            description={scope.representative.workspaceRoot}
            detail={translator.message("sidebar.project.show")}
            onPress={() => setProjectsHidden(scope.projectRefs, false)}
          />
        ))
      )}
    </SettingsSection>
  );
}
