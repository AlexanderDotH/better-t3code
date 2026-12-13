import type { McpServerScope } from "@t3tools/contracts";

import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { useInterfaceTranslator } from "../../hooks/useInterfaceTranslator";

export interface McpScopeFilterProject {
  readonly key: string;
  readonly name: string;
}

export interface McpScopeFilterControlsProps {
  readonly scope: McpServerScope;
  readonly projectKey: string;
  readonly projects: ReadonlyArray<McpScopeFilterProject>;
  readonly onScopeChange: (scope: McpServerScope) => void;
  readonly onProjectKeyChange: (projectKey: string) => void;
}

export function McpScopeFilterControls(props: McpScopeFilterControlsProps) {
  const translate = useInterfaceTranslator().message;
  const selectedProject =
    props.projects.find((project) => project.key === props.projectKey) ?? props.projects[0] ?? null;

  return (
    <div data-mcp-scope-controls="true" className="@container/mcp-scope px-3 py-3 sm:px-4">
      <div className="flex flex-col gap-3 @min-[32rem]/mcp-scope:flex-row @min-[32rem]/mcp-scope:items-center @min-[32rem]/mcp-scope:justify-between @min-[32rem]/mcp-scope:gap-8">
        <h3 className="text-sm font-medium text-foreground">
          {translate("settings.mcp.scope.label")}
        </h3>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Select
            value={props.scope}
            onValueChange={(value) => {
              if (value === "global" || value === "project") props.onScopeChange(value);
            }}
          >
            <SelectTrigger
              className="min-w-40"
              size="sm"
              aria-label={translate("settings.mcp.scope.label")}
            >
              <SelectValue>
                {translate(
                  props.scope === "global"
                    ? "settings.mcp.scope.global"
                    : "settings.mcp.scope.project",
                )}
              </SelectValue>
            </SelectTrigger>
            <SelectPopup>
              <SelectItem value="global">{translate("settings.mcp.scope.global")}</SelectItem>
              <SelectItem value="project">{translate("settings.mcp.scope.project")}</SelectItem>
            </SelectPopup>
          </Select>
          {props.scope === "project" ? (
            <Select
              value={selectedProject?.key}
              disabled={props.projects.length === 0}
              onValueChange={(value) => props.onProjectKeyChange(value ?? "")}
            >
              <SelectTrigger
                className="min-w-48"
                size="sm"
                aria-label={translate("settings.mcp.scope.project")}
              >
                <SelectValue>
                  {selectedProject?.name ?? translate("settings.mcp.scope.noProject")}
                </SelectValue>
              </SelectTrigger>
              <SelectPopup>
                {props.projects.map((project) => (
                  <SelectItem key={project.key} value={project.key}>
                    {project.name}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          ) : null}
        </div>
      </div>
    </div>
  );
}
