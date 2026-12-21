import type { EnvironmentId, SkillDescriptor } from "@t3tools/contracts";
import { useState } from "react";
import { useGT } from "gt-react";
import { agentSettingsEnvironment } from "~/state/agentSettings";
import { useInterfaceTranslator } from "~/hooks/useInterfaceTranslator";
import { useSettingsCommand, useSettingsMutation } from "../settings/useSettingsMutation";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Textarea } from "../ui/textarea";
interface SkillDraft {
  readonly name: string;
  readonly description: string;
  readonly displayName: string;
  readonly shortDescription: string;
  readonly body: string;
}

function draftFromSkill(skill: SkillDescriptor | null): SkillDraft {
  if (!skill) {
    return {
      name: "",
      description: "",
      displayName: "",
      shortDescription: "",
      body: "# Guidance\n\n",
    };
  }
  return {
    name: skill.name,
    description: skill.description ?? "",
    displayName: skill.displayName ?? "",
    shortDescription: skill.shortDescription ?? "",
    body: skill.body ?? "",
  };
}

export function skillTarget(skill: SkillDescriptor) {
  return {
    scope: skill.scope,
    name: skill.name,
    path: skill.path,
    ...(skill.projectId ? { projectId: skill.projectId } : {}),
    ...(skill.projectCwd ? { projectCwd: skill.projectCwd } : {}),
  };
}

export function SkillEditorDialog({
  environmentId,
  skill,
  onClose,
  onSaved,
}: {
  environmentId: EnvironmentId;
  skill: SkillDescriptor | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const translator = useInterfaceTranslator();
  const [current, setCurrent] = useState(skill);
  const [draft, setDraft] = useState(() => draftFromSkill(skill));
  const [error, setError] = useState<string | null>(null);
  const createSkill = useSettingsCommand(agentSettingsEnvironment.skills.create);
  const updateSkill = useSettingsCommand(agentSettingsEnvironment.skills.update);
  const renameSkill = useSettingsCommand(agentSettingsEnvironment.skills.rename);
  const save = useSettingsMutation({
    mutationFn: async () => {
      const { name, ...content } = draft;
      if (!name.trim() || !draft.description.trim())
        throw new Error(translator.message("settings.skills.required"));
      if (!current) return createSkill({ environmentId, input: { scope: "global", ...draft } });
      let target = skillTarget(current);
      if (name.trim() !== current.name) {
        const renamed = await renameSkill({ environmentId, input: { target, newName: name } });
        setCurrent(renamed.skill);
        target = skillTarget(renamed.skill);
      }
      return updateSkill({ environmentId, input: { target, ...content } });
    },
    onSuccess: onSaved,
    onError: (failure) =>
      setError(
        failure instanceof Error
          ? failure.message
          : translator.message("settings.skills.saveFailed"),
      ),
  });
  const gt = useGT();
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !save.isPending) onClose();
      }}
    >
      <DialogPopup className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{skill ? gt`Edit skill` : gt`New skill`}</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <div className="grid gap-2">
            <Label>{translator.message("settings.skills.name")}</Label>
            <Input
              disabled={Boolean(current?.sharing?.target.length)}
              value={draft.name}
              placeholder="review-follow-up"
              onChange={(event) => setDraft({ ...draft, name: event.currentTarget.value })}
            />
          </div>
          <div className="grid gap-2">
            <Label>{translator.message("settings.skills.description")}</Label>
            <Input
              value={draft.description}
              placeholder={translator.message("settings.skills.descriptionPlaceholder")}
              onChange={(event) => setDraft({ ...draft, description: event.currentTarget.value })}
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="grid gap-2">
              <Label>{translator.message("settings.skills.displayName")}</Label>
              <Input
                value={draft.displayName}
                placeholder={translator.message("settings.skills.displayNamePlaceholder")}
                onChange={(event) => setDraft({ ...draft, displayName: event.currentTarget.value })}
              />
            </div>
            <div className="grid gap-2">
              <Label>{translator.message("settings.skills.shortDescription")}</Label>
              <Input
                value={draft.shortDescription}
                placeholder={translator.message("settings.skills.shortDescriptionPlaceholder")}
                onChange={(event) =>
                  setDraft({
                    ...draft,
                    shortDescription: event.currentTarget.value,
                  })
                }
              />
            </div>
          </div>
          <div className="grid gap-2">
            <Label>{translator.message("settings.skills.instructions")}</Label>
            <Textarea
              variant="code"
              size="sm"
              value={draft.body}
              onChange={(event) => setDraft({ ...draft, body: event.currentTarget.value })}
            />
          </div>
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
        </DialogPanel>
        <DialogFooter>
          <Button disabled={save.isPending} variant="outline" onClick={() => onClose()}>
            {translator.message("common.cancel")}
          </Button>
          <Button disabled={save.isPending} onClick={() => save.mutate()}>
            {translator.message("settings.skills.save")}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
