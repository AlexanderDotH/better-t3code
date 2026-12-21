import { useGT } from "gt-react";
import {
  ArrowUpIcon,
  ChevronDownIcon,
  ClockIcon,
  FileCodeIcon,
  MessageSquareIcon,
  MicIcon,
  PanelRightIcon,
  PlusIcon,
  ReplyIcon,
  SquarePenIcon,
} from "lucide-react";
import type { CSSProperties } from "react";

import { useInterfaceTranslator } from "../../hooks/useInterfaceTranslator";
import { useBetterT3DeviceFeature } from "../../hooks/useBetterT3Feature";
import { useClientSettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { SettingExample } from "./SettingExample";

const EXAMPLE_MODEL = "GPT-5.4";
const EXAMPLE_PROJECT = "Web";

function MiniComposer({ collapse }: { collapse?: boolean }) {
  const expanded = collapse === false;
  const translate = useInterfaceTranslator().message;
  return (
    <div
      data-example-part={collapse ? "collapse" : undefined}
      className={cn(
        "relative flex items-center gap-2 overflow-hidden rounded-xl border border-border/70 bg-card px-2.5 text-muted-foreground shadow-xs",
        expanded ? "h-18 items-end pb-2" : "h-9",
      )}
    >
      <PlusIcon className={cn("size-3.5 shrink-0", expanded && "mb-1")} />
      <span className={cn("truncate text-placeholder", expanded && "absolute inset-x-2.5 top-2")}>
        {translate("settings.betterT3.preview.chat.prompt")}
      </span>
      <span className="ms-auto flex items-center gap-2">
        {expanded && <span className="text-2xs">{EXAMPLE_MODEL}</span>}
        <span className="flex size-5 items-center justify-center rounded-full bg-message-action text-message-action-foreground">
          <ArrowUpIcon className="size-3" />
        </span>
      </span>
    </div>
  );
}

export function ComposerScrollExample({ label, collapse }: { label: string; collapse: boolean }) {
  const t = useInterfaceTranslator().message;
  return (
    <SettingExample label={label} value={collapse}>
      <div className="relative mx-auto h-40 max-w-80 overflow-hidden rounded-lg border border-border/70 bg-background p-2.5">
        <div data-example-part="scroll" className="space-y-2">
          <div className="ms-auto w-fit max-w-full truncate rounded-xl bg-message px-2.5 py-1 text-message-foreground">
            {t("settings.betterT3.preview.examples.chat.request")}
          </div>
          <div className="flex items-center gap-1.5 text-muted-foreground">
            <FileCodeIcon className="size-3.5" />
            {t("settings.betterT3.preview.chat.tool")}
          </div>
          {collapse && (
            <div className="ms-auto w-fit max-w-full truncate rounded-xl bg-message px-2.5 py-1 text-message-foreground">
              {t("settings.betterT3.preview.examples.chat.reply")}
            </div>
          )}
        </div>
        <div className="absolute inset-x-0 bottom-0 bg-background p-2">
          <MiniComposer collapse={collapse} />
        </div>
      </div>
    </SettingExample>
  );
}

export function WorkingStatusExample({ label, header }: { label: string; header: boolean }) {
  const t = useInterfaceTranslator().message;
  return (
    <SettingExample label={label} value={header}>
      <div className="relative mx-auto max-w-80 rounded-lg border border-border/70 bg-background">
        <div className="flex h-8 items-center justify-between border-b border-border/70 px-2.5 text-muted-foreground">
          <MessageSquareIcon className="size-3.5" />
          <PanelRightIcon className="size-3.5" />
        </div>
        <div className="flex h-12 items-center gap-2 px-3 text-muted-foreground">
          <FileCodeIcon className="size-3.5" />
          {t("settings.betterT3.preview.chat.tool")}
        </div>
        <div
          data-example-part={header ? "to-header" : "to-composer"}
          className={cn(
            "absolute inset-x-0 flex h-8 items-center justify-center gap-1.5 text-2xs text-muted-foreground tabular-nums",
            header ? "top-0" : "top-20",
          )}
        >
          <ClockIcon className="size-3.5 text-primary" />
          <span>0:18</span>
          <span>·</span>
          <span>↑ 986</span>
          <span>↓ 262</span>
        </div>
        <div className="px-2 pt-8 pb-2">
          <MiniComposer />
        </div>
      </div>
    </SettingExample>
  );
}

export function ReplyExample({ label }: { label: string }) {
  const mode = useClientSettings((s) => s.replyPresentation);
  const t = useInterfaceTranslator().message;
  const side = mode === "side-chat";
  return (
    <SettingExample label={label} value={mode}>
      <div
        className={cn(
          "grid min-h-26 overflow-hidden rounded-lg border border-border/70 bg-background",
          side && "grid-cols-2",
        )}
      >
        <div className="space-y-2 p-3">
          <div>{t("settings.betterT3.preview.examples.chat.request")}</div>
          <div className="flex items-center gap-1 text-primary">
            <ReplyIcon className="size-3.5" />1
          </div>
        </div>
        <div
          data-example-part={side ? "side" : "appear"}
          className={cn(
            "flex items-start gap-1.5 p-2.5",
            side ? "border-s border-border bg-card" : "ms-5 mb-2 border-s-2 border-primary/40",
          )}
        >
          <ReplyIcon className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
          {t("settings.betterT3.preview.examples.chat.reply")}
        </div>
      </div>
    </SettingExample>
  );
}

export function SidebarClickExample({ label, enabled }: { label: string; enabled: boolean }) {
  const t = useInterfaceTranslator().message;
  const drafts = useBetterT3DeviceFeature("chat.draftIndicators");
  return (
    <SettingExample label={label} value={enabled}>
      <div className="mx-auto h-32 max-w-64 overflow-hidden rounded-lg border border-border/70 bg-sidebar p-2 text-sidebar-foreground">
        <div
          data-example-part="trigger"
          className="flex items-center gap-1.5 rounded-md bg-accent px-1.5 py-1 text-accent-foreground"
        >
          <ChevronDownIcon className={cn("size-3.5", !enabled && "-rotate-90")} />
          <span>{EXAMPLE_PROJECT}</span>
          <span className="ms-auto text-muted-foreground">⇧</span>
        </div>
        <div
          data-example-part={enabled ? "expand-list" : "close-list"}
          className={cn("overflow-hidden", !enabled && "h-0")}
        >
          {(["recent", "earlier", "inactive", "merged"] as const).map((item) => (
            <div className="flex h-5 items-center gap-1.5 ps-4 text-2xs" key={item}>
              <MessageSquareIcon className="size-3 shrink-0 text-muted-foreground" />
              <span className="truncate">
                {t(`settings.betterT3.preview.examples.sidebar.${item}`)}
              </span>
              {drafts && item === "recent" && (
                <SquarePenIcon className="ms-auto size-3 text-warning-foreground" />
              )}
            </div>
          ))}
        </div>
      </div>
    </SettingExample>
  );
}

const MARGIN_DIFF = ["− margin: 12,", "+ margin: 16,"] as const;

export function DiffLayoutExample({ label, split }: { label: string; split: boolean }) {
  return (
    <SettingExample label={label} value={split}>
      <div className="overflow-hidden rounded-lg border border-border/70 bg-background font-mono text-2xs">
        <div className="flex items-center gap-1.5 border-b border-border/70 px-3 py-2 text-muted-foreground">
          <FileCodeIcon className="size-3.5" />
          print.ts
        </div>
        <div className={cn("grid", split && "grid-cols-2 divide-x divide-border")}>
          <div className="bg-diff-deletion/10 px-2.5 py-1.5 text-diff-deletion-foreground">
            {MARGIN_DIFF[0]}
          </div>
          <div
            data-example-part={split ? "side" : "appear"}
            className="bg-diff-addition/10 px-2.5 py-1.5 text-diff-addition-foreground"
          >
            {MARGIN_DIFF[1]}
          </div>
        </div>
      </div>
    </SettingExample>
  );
}

const VOICE_BARS = [8, 17, 28, 12, 22, 32, 14, 6, 11, 20, 27, 16, 9, 10, 21, 13, 7];

export function SpeechPauseExample({ label, pauseMs }: { label: string; pauseMs: number }) {
  const gt = useGT();
  const { message: t, number } = useInterfaceTranslator();
  const seconds = gt`${{ seconds: number(pauseMs / 1000) }} s`;
  return (
    <SettingExample label={label} value={pauseMs}>
      <div
        className="rounded-lg border border-border/70 bg-background p-3"
        style={{ "--example-pause": `${pauseMs}ms` } as CSSProperties}
      >
        <div className="flex items-center gap-2">
          <MicIcon className="size-3.5 text-primary" />
          {t("settings.betterT3.preview.examples.chat.request")}
        </div>
        <div className="mt-4 flex h-10 items-center gap-1 pe-3">
          <div className="flex w-1/3 items-center gap-0.5">
            {VOICE_BARS.map((height) => (
              <span key={height} className="flex-1 rounded-full bg-primary" style={{ height }} />
            ))}
          </div>
          <div className="relative h-0.5 flex-1 bg-border">
            <div
              className="relative h-full"
              style={{ width: `${(pauseMs / Math.max(3000, pauseMs)) * 100}%` }}
            >
              <div data-example-part="silence" className="h-full origin-left bg-primary" />
              <span className="absolute end-0 bottom-1 translate-x-1/2 whitespace-nowrap text-2xs tabular-nums">
                {seconds}
              </span>
              <span
                data-example-part="sent"
                className="absolute end-0 top-1 flex size-5 translate-x-1/2 items-center justify-center rounded-full bg-message-action text-message-action-foreground"
              >
                <ArrowUpIcon className="size-3" />
              </span>
            </div>
          </div>
        </div>
      </div>
    </SettingExample>
  );
}
