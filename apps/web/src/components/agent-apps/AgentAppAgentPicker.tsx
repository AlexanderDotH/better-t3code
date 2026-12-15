import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type {
  AgentAppManifest,
  AgentAppSummary,
  EnvironmentId,
  ModelSelection,
} from "@t3tools/contracts";
import {
  AGENT_APP_AGENT_CHOICE_VERSION,
  agentAppModelNames,
  canWorkForApps,
} from "@t3tools/shared/agentUiTools";
import { createModelSelection, pickModelSelection } from "@t3tools/shared/model";
import { T, useGT, useMessages } from "gt-react";

import { useClientSettings, useEnvironmentSettings } from "../../hooks/useSettings";
import { getCustomModelOptionsByInstance } from "../../modelSelection";
import { providerInstanceEntriesFor } from "../../providerInstances";
import { agentAppsEnvironment } from "../../state/agentApps";
import { useProjects, useThreadShell } from "../../state/entities";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import type { ComposerControlSize } from "../chat/ComposerControl";
import {
  ComposerEffortColumn,
  ComposerPickerFooter,
  describeComposerEffort,
} from "../chat/ComposerModelEffort";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import type { TraitsSelectionInput } from "../chat/TraitsPicker";
import { scheduledTaskDefaultModel } from "../settings/scheduledTasksSettings.logic";
import { SETTINGS_PICKER_TRIGGER_CLASSNAME } from "../settings/settingsLayout";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import { agentAppErrorText } from "./agentApps.logic";

interface AppAgentProps {
  readonly environmentId: EnvironmentId;
  readonly app: AgentAppSummary;
  readonly manifest: AgentAppManifest | null;
}

/** The agent that works for an app now: the user's choice, or the app's own default. */
function useAppAgent({ environmentId, app, manifest }: AppAgentProps, size: ComposerControlSize) {
  const m = useMessages();
  const effortDisplay = useClientSettings((settings) => settings.effortDisplay);
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const settings = useEnvironmentSettings(environmentId);
  const projects = useProjects();
  const sourceShell = useThreadShell(
    app.sourceThreadId === undefined ? null : scopeThreadRef(environmentId, app.sourceThreadId),
  );
  const command = useAtomCommand(agentAppsEnvironment.setPreferences, { reportFailure: false });
  const canChoose = useAtomValue(agentAppsEnvironment.setPreferences.permissionAtom(environmentId));
  const version = config?.environment.capabilities.agentAppsVersion ?? 0;
  const isUsed = app.agents === true || app.permissions.includes("background");
  if (config === null || version < AGENT_APP_AGENT_CHOICE_VERSION || !isUsed) return null;

  const projectId = app.agentProjectId ?? sourceShell?.projectId ?? null;
  const project =
    projects.find((entry) => entry.environmentId === environmentId && entry.id === projectId) ??
    null;
  const entries = providerInstanceEntriesFor(config.providers, settings, projectId).filter(
    (entry) => entry.enabled && canWorkForApps(entry.snapshot, version),
  );
  const [documentModel] = manifest === null ? [] : agentAppModelNames(manifest.document);
  const documentEntry = entries.find((entry) =>
    entry.models.some((model) => model.slug === documentModel),
  );
  const ownDefault =
    documentEntry !== undefined && documentModel !== undefined
      ? createModelSelection(documentEntry.instanceId, documentModel)
      : scheduledTaskDefaultModel(settings, project, entries);
  const selection = app.agentModel ?? ownDefault;
  const fallback = entries[0];
  const instanceId = selection?.instanceId ?? fallback?.instanceId;
  if (instanceId === undefined) return null;

  const choose = async (agentModel: ModelSelection | null) => {
    const result = await command({ environmentId, input: { id: app.id, agentModel } });
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: agentAppErrorText(squashAtomCommandFailure(result), m),
      });
    }
  };
  const entry = entries.find((candidate) => candidate.instanceId === instanceId);
  // Effort and speed, written straight into the app's choice like the composer writes a draft.
  const traits: TraitsSelectionInput | null =
    selection === null || entry === undefined
      ? null
      : {
          provider: entry.driverKind,
          instanceId: selection.instanceId,
          models: entry.models,
          model: selection.model,
          modelOptions: selection.options ?? [],
          allowPromptInjectedEffort: false,
          allowAutoReasoning: false,
          onModelOptionsChange: (options) =>
            void choose(createModelSelection(selection.instanceId, selection.model, options)),
        };
  const effort = describeComposerEffort(traits, effortDisplay, size, m);
  return {
    choose,
    isChosen: app.agentModel !== undefined,
    disabled: !canChoose,
    picker: {
      environmentId,
      activeInstanceId: instanceId,
      model: selection?.model ?? "",
      lockedProvider: null,
      fallbackToFirstModel: false,
      instanceEntries: entries,
      modelOptionsByInstance: getCustomModelOptionsByInstance(
        settings,
        config.providers,
        instanceId,
        selection?.model ?? null,
      ),
      isComposerOwned: false,
      disabled: !canChoose,
      onInstanceModelChange: (nextInstanceId, model) =>
        void choose(pickModelSelection(selection, nextInstanceId, model)),
      size,
      triggerSuffix: effort.suffix,
      triggerDetail: effort.detail,
      effortColumn: <ComposerEffortColumn traits={traits} />,
      footer: <ComposerPickerFooter traits={traits} />,
    } satisfies React.ComponentProps<typeof ProviderModelPicker>,
  };
}

/** Switches an app's agent from its title bar, for example when a plan's usage is used up. */
export function AgentAppAgentPicker(props: AppAgentProps) {
  const gt = useGT();
  const agent = useAppAgent(props, "xs");
  if (agent === null) return null;
  return (
    <ProviderModelPicker
      {...agent.picker}
      popupAlign="end"
      placeholder={gt`Choose agent`}
      triggerAriaLabel={gt`Agent of this app`}
      triggerClassName="min-w-0 max-w-44 max-md:hidden"
    />
  );
}

export function AgentAppAgentField(props: AppAgentProps) {
  const gt = useGT();
  const agent = useAppAgent(props, "sm");
  if (agent === null) return null;
  const { choose, disabled, isChosen, picker } = agent;
  return (
    <div className="grid gap-1.5">
      <span className="font-medium text-sm">
        <T context="label, the AI agent that works for an app">Agent</T>
      </span>
      <div className="flex flex-wrap items-center gap-1.5">
        <ProviderModelPicker
          {...picker}
          placeholder={gt`Choose agent`}
          triggerAriaLabel={gt`Agent of this app`}
          triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
        />
        {isChosen ? (
          <Button
            type="button"
            size="xs"
            variant="ghost"
            disabled={disabled}
            onClick={() => void choose(null)}
          >
            <T>Use the app’s default</T>
          </Button>
        ) : null}
      </div>
      <p className="text-muted-foreground text-xs">
        <T>
          This model does the app’s AI work, and what the app sends goes to its provider. Only Codex
          and Claude can search the web. Files it cannot read are set aside until you choose one
          that can.
        </T>
      </p>
    </div>
  );
}
