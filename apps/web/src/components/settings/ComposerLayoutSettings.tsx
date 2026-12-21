import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { useGT } from "gt-react";
import {
  ArrowUpIcon,
  ChartNoAxesColumnIcon,
  CheckIcon,
  ChevronDownIcon,
  MicIcon,
  PlusIcon,
  ShieldCheckIcon,
} from "lucide-react";

import { useInterfaceTranslator } from "../../hooks/useInterfaceTranslator";
import { updateClientSettings, useClientSettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { SettingsPreviewOption } from "./BetterT3SettingsPreview";
import { ExamplePlayButton, useExampleReplay } from "./SettingExample";
import { ComposerScrollExample } from "./ChatSettingExamples";
import { Switch } from "../ui/switch";
import { SettingResetButton, SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

const COMPOSER_LAYOUTS = ["current", "classic"] as const;

type Layout = (typeof COMPOSER_LAYOUTS)[number];
const MODEL = "GPT-5.4";

function ComposerLayoutPreview({ classic }: { classic: boolean }) {
  const gt = useGT();
  const translate = useInterfaceTranslator().message;
  const effort = gt`High`;
  const model = (
    <span className="flex items-center gap-1">
      {MODEL}
      {classic && <ChevronDownIcon className="size-3" />}
    </span>
  );
  return (
    <div className="better-t3-option-crop flex h-56 flex-col items-center justify-end gap-2 bg-muted/40 p-4 text-2xs group-hover/option:bg-muted/60">
      <div className="flex w-full max-w-80 justify-end pe-7">
        <div
          data-example-part="menu"
          className={cn(
            "overflow-hidden rounded-lg border border-border/70 bg-popover text-popover-foreground shadow-sm",
            classic ? "w-32" : "w-60",
          )}
        >
          <div className={cn("grid", !classic && "grid-cols-2")}>
            {!classic && (
              <div className="space-y-0.5 p-1.5">
                <div className="px-1.5 text-muted-foreground">{gt`Model`}</div>
                <div className="flex items-center justify-between rounded-md bg-accent px-1.5 py-1 text-accent-foreground">
                  {MODEL}
                  <CheckIcon className="size-3" />
                </div>
                <div className="px-1.5 py-1">{MODEL} mini</div>
              </div>
            )}
            <div
              className={cn(
                "space-y-0.5 p-1.5",
                !classic && "border-s border-border/70 bg-muted/40",
              )}
            >
              <div className="truncate px-1.5 text-muted-foreground">{gt({
                context: "heading for reasoning effort levels",
              })`Effort`}</div>
              {classic && <div className="px-1.5 py-1">{gt`Low`}</div>}
              <div
                data-example-part="previous"
                className="rounded-md px-1.5 py-1"
              >{gt`Medium`}</div>
              <div
                data-example-part="next"
                className="flex items-center justify-between rounded-md bg-accent px-1.5 py-1 text-accent-foreground"
              >
                {effort}
                <CheckIcon className="size-3" />
              </div>
            </div>
          </div>
          {!classic && (
            <div className="flex items-center gap-1 border-t border-border/70 px-3 py-1 text-muted-foreground">
              <ShieldCheckIcon className="size-3" />
              {gt`Permissions`}
            </div>
          )}
        </div>
      </div>
      <div
        className={cn(
          "w-full max-w-80 space-y-3 border border-border/70 bg-card p-2.5 shadow-xs",
          classic ? "rounded-3xl" : "rounded-2xl",
        )}
      >
        <div className="truncate px-1 text-xs">
          {translate("settings.betterT3.preview.examples.chat.request")}
        </div>
        <div className="flex items-center gap-2 text-muted-foreground">
          <PlusIcon className="me-auto size-4" />
          {classic && model}
          <span
            data-example-part="trigger"
            className="flex min-w-0 items-center gap-1 rounded-md bg-accent px-1.5 py-1 text-accent-foreground"
          >
            {classic ? <ChartNoAxesColumnIcon className="size-3" /> : model}
            <span className="grid min-w-0">
              <span
                data-example-part="before"
                className="col-start-1 row-start-1 truncate opacity-0"
              >{gt`Medium`}</span>
              <span data-example-part="after" className="col-start-1 row-start-1 truncate">
                {effort}
              </span>
            </span>
            {classic && <ChevronDownIcon className="size-3" />}
          </span>
          <MicIcon className="size-3.5 shrink-0" />
          <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-message-action text-message-action-foreground">
            <ArrowUpIcon className="size-3.5" />
          </span>
        </div>
      </div>
    </div>
  );
}

function LayoutPicker({
  layout,
  label,
  id,
  replay,
}: {
  layout: Layout;
  label: string;
  id: number;
  replay: () => void;
}) {
  const translate = useInterfaceTranslator().message;
  const gt = useGT();
  function select(next: Layout) {
    if (layout === next) replay();
    else updateClientSettings({ composerLayout: next });
  }
  return (
    <div
      className="grid grid-cols-1 gap-3 py-3 @min-[36rem]/settings-row:grid-cols-2"
      role="radiogroup"
      aria-label={label}
      onKeyDown={(event) => {
        const next =
          event.key === "Home"
            ? "current"
            : event.key === "End"
              ? "classic"
              : ["ArrowLeft", "ArrowRight", "ArrowDown", "ArrowUp"].includes(event.key)
                ? layout === "classic"
                  ? "current"
                  : "classic"
                : null;
        if (!next) return;
        event.preventDefault();
        select(next);
        const options = event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]');
        options[COMPOSER_LAYOUTS.indexOf(next)]?.focus();
      }}
    >
      {COMPOSER_LAYOUTS.map((candidate) => {
        const selected = candidate === layout;
        return (
          <SettingsPreviewOption
            key={candidate}
            label={translate(`settings.composer.layout.${candidate}`)}
            selected={selected}
            tabIndex={selected ? 0 : -1}
            description={
              candidate === "classic"
                ? gt`Effort has its own button.`
                : gt`Choose the model and effort in one menu.`
            }
            onSelect={() => select(candidate)}
          >
            <div key={selected ? id : 0} data-example-playing={selected && id > 0}>
              <ComposerLayoutPreview classic={candidate === "classic"} />
            </div>
          </SettingsPreviewOption>
        );
      })}
    </div>
  );
}

export function ComposerLayoutSettings() {
  const gt = useGT();
  const translate = useInterfaceTranslator().message;
  const searchableSetting = useSearchableSetting();
  const layout = useClientSettings((settings) => settings.composerLayout);
  const collapseOnScroll = useClientSettings((settings) => settings.composerCollapseOnScroll);
  const { id, replay } = useExampleReplay(layout);
  const layoutLabel = translate("settings.composer.layout.label");
  const collapseRow = searchableSetting("composer-collapse");
  return (
    <>
      <SettingsRow
        {...searchableSetting("composer-layout")}
        title={layoutLabel}
        description={translate("settings.composer.layout.description")}
        control={<ExamplePlayButton label={layoutLabel} replay={replay} />}
        resetAction={
          layout !== DEFAULT_CLIENT_SETTINGS.composerLayout ? (
            <SettingResetButton
              ariaLabel={translate("settings.common.resetAria", { label: layoutLabel })}
              onClick={() =>
                updateClientSettings({ composerLayout: DEFAULT_CLIENT_SETTINGS.composerLayout })
              }
            />
          ) : null
        }
      >
        <LayoutPicker layout={layout} label={layoutLabel} id={id} replay={replay} />
      </SettingsRow>
      <SettingsRow
        {...collapseRow}
        description={gt`Collapse the composer to one line when you scroll the conversation. Focus it or start typing to expand it again.`}
        resetAction={
          collapseOnScroll !== DEFAULT_CLIENT_SETTINGS.composerCollapseOnScroll ? (
            <SettingResetButton
              ariaLabel={translate("settings.common.resetAria", { label: collapseRow.title })}
              onClick={() =>
                updateClientSettings({
                  composerCollapseOnScroll: DEFAULT_CLIENT_SETTINGS.composerCollapseOnScroll,
                })
              }
            />
          ) : null
        }
        control={
          <Switch
            checked={collapseOnScroll}
            onCheckedChange={(checked) =>
              updateClientSettings({ composerCollapseOnScroll: Boolean(checked) })
            }
            aria-label={collapseRow.title}
          />
        }
      >
        <ComposerScrollExample label={collapseRow.title} collapse={collapseOnScroll} />
      </SettingsRow>
    </>
  );
}
