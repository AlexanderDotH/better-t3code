import { useAtomValue } from "@effect/atom-react";
import { AuthSettingsWriteScope, type ProjectSpeechProfile } from "@t3tools/contracts";
import { ChevronRightIcon, RefreshCwIcon, TriangleAlertIcon } from "lucide-react";
import { useState } from "react";

import { useInterfaceTranslator } from "../../hooks/useInterfaceTranslator";
import type { SidebarProjectGroupMember } from "../../sidebarProjectGrouping";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentScope } from "../../state/session";
import { serverEnvironment } from "../../state/server";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { Spinner } from "../ui/spinner";
import { LearnedSpeechVocabulary } from "./LearnedSpeechVocabulary";
import { SettingsRow } from "./settingsLayout";
import { useSettingsCommand, useSettingsMutation } from "./useSettingsMutation";
import { ProjectVoiceOptions } from "./VoiceInputSettings";

type ProfileStatus = "not-indexed" | "indexed" | "basic" | "unavailable";

function formatUpdatedAt(value: string, format: (date: Date) => string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : format(date);
}

function ProfileStatusBadge({ status }: { readonly status: ProfileStatus }) {
  const translate = useInterfaceTranslator().message;
  const variant =
    status === "indexed"
      ? "success"
      : status === "basic"
        ? "info"
        : status === "unavailable"
          ? "warning"
          : "outline";
  const messageId =
    status === "not-indexed"
      ? "settings.voice.profile.status.notIndexed"
      : status === "indexed"
        ? "settings.voice.profile.status.indexed"
        : status === "basic"
          ? "settings.voice.profile.status.basic"
          : "settings.voice.profile.status.unavailable";

  return (
    <Badge variant={variant} size="sm">
      {translate(messageId)}
    </Badge>
  );
}

function ProfilePayload({ profile }: { readonly profile: ProjectSpeechProfile }) {
  const translator = useInterfaceTranslator();
  const translate = translator.message;
  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <h5 className="text-xs font-medium text-foreground">
          {translate("settings.voice.profile.keyterms")}
        </h5>
        {profile.keyterms.length > 0 ? (
          <div className="flex flex-wrap gap-1.5">
            {profile.keyterms.map((keyterm) => (
              <Badge key={keyterm} variant="outline">
                {keyterm}
              </Badge>
            ))}
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">
            {translate("settings.voice.profile.noKeyterms")}
          </p>
        )}
      </div>

      <div className="space-y-1.5">
        <h5 className="text-xs font-medium text-foreground">
          {translate("settings.voice.profile.prompt")}
        </h5>
        <pre className="whitespace-pre-wrap break-words rounded-lg border bg-muted/30 p-3 font-sans text-xs leading-relaxed text-foreground">
          {profile.contextPrompt}
        </pre>
      </div>

      <div className="space-y-1.5">
        <h5 className="text-xs font-medium text-foreground">
          {translate("settings.voice.profile.technologies")}
        </h5>
        {profile.technologies.length > 0 ? (
          <div className="flex flex-wrap gap-1.5">
            {profile.technologies.map((technology) => (
              <Badge key={technology} variant="secondary">
                {technology}
              </Badge>
            ))}
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">
            {translate("settings.voice.profile.noTechnologies")}
          </p>
        )}
      </div>

      {profile.warning ? (
        <p className="flex items-start gap-1.5 text-xs text-warning" role="status">
          <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
          <span>{profile.warning}</span>
        </p>
      ) : null}

      <p className="text-2xs text-muted-foreground">
        {translate("settings.voice.profile.updated")}{" "}
        <time dateTime={profile.updatedAt}>
          {formatUpdatedAt(profile.updatedAt, (date) =>
            translator.date(date, { timeStyle: "short" }),
          )}
        </time>
      </p>
    </div>
  );
}

export function ProjectSpeechSettings({
  project,
  connected,
}: {
  readonly project: SidebarProjectGroupMember;
  readonly connected: boolean;
}) {
  const translate = useInterfaceTranslator().message;
  const { environmentId, id: projectId } = project;
  const target = { environmentId, input: { projectId } };
  const query = useEnvironmentQuery(
    connected ? serverEnvironment.projectSpeechProfileQuery(target) : null,
  );
  const canIndex = useAtomValue(
    serverEnvironment.indexProjectSpeechProfile.permissionAtom(environmentId),
  );
  const canUseBasic = useAtomValue(
    serverEnvironment.createBasicProjectSpeechProfile.permissionAtom(environmentId),
  );
  const canConfigure = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const index = useSettingsCommand(serverEnvironment.indexProjectSpeechProfile);
  const createBasic = useSettingsCommand(serverEnvironment.createBasicProjectSpeechProfile);
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState<"index" | "basic" | null>(null);
  const action = useSettingsMutation({
    mutationFn: (kind: "index" | "basic") =>
      kind === "index" ? index(target) : createBasic(target),
    onMutate: () => setFailed(null),
    onSuccess: () => {
      query.refresh();
      setOpen(true);
    },
    onError: (_, kind) => setFailed(kind),
  });
  const profile = query.data;
  const unavailable = !connected || Boolean(query.error);
  const busy = action.isPending || query.isPending;
  const reindex = profile?.source === "indexed";
  const indexLabel = translate(
    reindex ? "settings.voice.profile.reindex" : "settings.voice.profile.index",
  );
  const name = [project.environmentLabel, project.workspaceRoot].filter(Boolean).join(" · ");
  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <SettingsRow
        title={
          <span className="flex min-w-0 flex-wrap items-center gap-2">
            <span className="truncate">{project.title}</span>
            {query.isPending ? (
              <Spinner className="size-3.5" />
            ) : (
              <ProfileStatusBadge
                status={unavailable ? "unavailable" : (profile?.source ?? "not-indexed")}
              />
            )}
          </span>
        }
        description={<span className="wrap-anywhere">{name}</span>}
        status={
          failed ? (
            <span role="alert" className="text-destructive">
              {translate(
                failed === "index"
                  ? "settings.voice.profile.indexFailed"
                  : "settings.voice.profile.basicFailed",
              )}
            </span>
          ) : unavailable ? (
            translate("settings.voice.profile.unavailable")
          ) : undefined
        }
        control={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              disabled={!canIndex || !connected || busy}
              aria-busy={action.variables === "index"}
              aria-label={translate("settings.voice.profile.indexAria", {
                action: indexLabel,
                project: project.title,
              })}
              onClick={() => action.mutate("index")}
            >
              {action.variables === "index"
                ? translate(
                    reindex
                      ? "settings.voice.profile.reindexing"
                      : "settings.voice.profile.indexing",
                  )
                : indexLabel}
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={!canUseBasic || !connected || busy || profile?.source === "basic"}
              aria-busy={action.variables === "basic"}
              aria-label={translate("settings.voice.profile.basicAria", { project: project.title })}
              onClick={() => action.mutate("basic")}
            >
              {translate(
                action.variables === "basic"
                  ? "settings.voice.profile.creating"
                  : "settings.voice.profile.basic",
              )}
            </Button>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={translate("settings.voice.context.refresh")}
              disabled={!connected || busy}
              onClick={query.refresh}
            >
              <RefreshCwIcon aria-hidden />
            </Button>
          </div>
        }
      >
        <CollapsibleTrigger
          className="group flex w-full items-center gap-1 py-2 text-xs font-medium text-muted-foreground hover:text-foreground"
          aria-label={translate("settings.voice.profile.toggle", { project: project.title })}
        >
          <ChevronRightIcon aria-hidden className="size-3.5 group-data-panel-open:rotate-90" />
          {translate("settings.voice.context.title")}
        </CollapsibleTrigger>
        <CollapsiblePanel>
          <div className="space-y-4 pb-3 pt-2">
            {profile ? (
              <ProfilePayload profile={profile} />
            ) : (
              !unavailable && (
                <p className="text-xs text-muted-foreground">
                  {translate(
                    query.isPending
                      ? "settings.voice.profile.loading"
                      : "settings.voice.profile.missing",
                  )}
                </p>
              )
            )}
            {connected && (
              <>
                <LearnedSpeechVocabulary project={project} disabled={!canConfigure} />
                <ProjectVoiceOptions
                  environmentId={environmentId}
                  projectId={projectId}
                  disabled={!canConfigure}
                />
              </>
            )}
          </div>
        </CollapsiblePanel>
      </SettingsRow>
    </Collapsible>
  );
}
