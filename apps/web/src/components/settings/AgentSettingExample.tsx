import type { BetterT3FeatureId } from "@t3tools/contracts";
import {
  BotIcon,
  ClipboardCheckIcon,
  FileSearchIcon,
  MessagesSquareIcon,
  FilesIcon,
  ListChecksIcon,
  MessageSquareIcon,
  SearchIcon,
  type LucideIcon,
} from "lucide-react";

import { useInterfaceTranslator } from "../../hooks/useInterfaceTranslator";
import { cn } from "../../lib/utils";
import { SettingExample } from "./SettingExample";

type AgentExample = Extract<
  BetterT3FeatureId,
  "agent.fetch" | "agent.parallelPlanImplementation" | "agent.projectCoordination"
>;

function Step({ icon: Icon, title, detail }: { icon: LucideIcon; title: string; detail?: string }) {
  return (
    <div className="flex min-w-0 flex-col items-center gap-1 rounded-lg border border-border/70 bg-card px-1 py-2 text-center shadow-xs">
      <Icon className="size-4 text-primary" />
      <span className="text-2xs font-medium wrap-anywhere">{title}</span>
      {detail && <span className="text-3xs text-muted-foreground wrap-anywhere">{detail}</span>}
    </div>
  );
}

function Connector({ fork, reverse = false }: { fork: boolean; reverse?: boolean }) {
  return (
    <svg
      viewBox="0 0 40 100"
      preserveAspectRatio="none"
      className={cn("h-full w-full text-primary", reverse && "rotate-180")}
      fill="none"
      aria-hidden
    >
      <path
        d={fork ? "M0 50 C24 50 16 24 40 24 M0 50 C24 50 16 76 40 76" : "M0 50 H40"}
        stroke="currentColor"
        strokeWidth="1.5"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

export function AgentSettingExample({
  feature,
  enabled,
  label,
}: {
  feature: AgentExample;
  enabled: boolean;
  label: string;
}) {
  const t = useInterfaceTranslator().message;
  const coordination = feature === "agent.projectCoordination";
  const fetch = feature === "agent.fetch";
  const parallel = enabled && !coordination;
  const caption = t(`settings.betterT3.preview.${feature}.${enabled ? "on" : "off"}`);
  const agent = t("settings.betterT3.preview.agent.agent");
  const chat = t("settings.betterT3.tab.chat");
  return (
    <SettingExample label={label} value={enabled} caption={caption}>
      <div className="grid min-h-28 grid-cols-[minmax(0,1fr)_8%_minmax(0,1.15fr)_8%_minmax(0,1fr)] items-center">
        {coordination ? (
          <Step icon={MessageSquareIcon} title={`${chat} A`} detail="login.ts" />
        ) : fetch ? (
          <Step
            icon={SearchIcon}
            title={t("settings.betterT3.preview.agent.prompt")}
            detail="login.ts"
          />
        ) : (
          <Step
            icon={ListChecksIcon}
            title={t("settings.betterT3.preview.agent.plan")}
            detail="login.ts"
          />
        )}
        <div data-example-part="link" className="h-full">
          <Connector fork={parallel} />
        </div>
        <div data-example-part="middle" className="grid gap-2">
          {coordination ? (
            <Step
              icon={enabled ? MessagesSquareIcon : FilesIcon}
              title={enabled ? t("settings.betterT3.preview.agent.coordinated") : "login.ts"}
            />
          ) : parallel ? (
            <>
              <Step
                icon={fetch ? FileSearchIcon : BotIcon}
                title={fetch ? "login.ts" : t("settings.betterT3.preview.examples.flow.code")}
              />
              <Step
                icon={fetch ? FileSearchIcon : BotIcon}
                title={fetch ? "login.test.ts" : t("settings.betterT3.preview.examples.flow.tests")}
              />
            </>
          ) : (
            <Step icon={fetch ? FileSearchIcon : BotIcon} title={agent} />
          )}
        </div>
        <div data-example-part="join" className="h-full">
          <Connector fork={parallel} reverse={parallel} />
        </div>
        <div data-example-part="end">
          {coordination ? (
            <Step
              icon={MessageSquareIcon}
              title={`${chat} B`}
              detail={enabled ? "login.test.ts" : "login.ts"}
            />
          ) : (
            <Step
              icon={fetch ? MessageSquareIcon : ClipboardCheckIcon}
              title={
                fetch ? t("settings.betterT3.preview.answer") : t("settings.betterT3.preview.check")
              }
            />
          )}
        </div>
      </div>
    </SettingExample>
  );
}
