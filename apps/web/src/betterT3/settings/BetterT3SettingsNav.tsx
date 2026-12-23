import {
  BETTER_T3_SETTINGS_CATEGORY_IDS,
  type BetterT3SettingsCategoryId,
} from "@t3tools/client-runtime/better-t3-settings-layout";
import { BETTER_T3_FEATURE_REGISTRY } from "@t3tools/contracts";
import { useLocation, useNavigate } from "@tanstack/react-router";
import {
  BotIcon,
  BrainIcon,
  ChartColumnIcon,
  CpuIcon,
  FolderGit2Icon,
  MessageSquareTextIcon,
  MicIcon,
  PaletteIcon,
  PanelLeftIcon,
  PencilLineIcon,
  PlugIcon,
  Settings2Icon,
} from "lucide-react";
import type { ComponentType } from "react";

import { buildBetterT3FeatureSearchItems } from "../../components/settings/BetterT3SettingsSearch";
import type { SettingsSearchItem } from "../../components/settings/settingsSearch";
import { SidebarMenuButton, SidebarMenuItem } from "../../components/ui/sidebar";
import { isElectron } from "../../env";
import { useInterfaceTranslator } from "../../hooks/useInterfaceTranslator";
import { cn } from "../../lib/utils";
import { attachHoverMarker } from "../../microMotionMarkers";

const BETTER_T3_CATEGORY_ICONS: Readonly<
  Record<BetterT3SettingsCategoryId, ComponentType<{ className?: string }>>
> = {
  general: Settings2Icon,
  appearance: PaletteIcon,
  chat: MessageSquareTextIcon,
  composer: PencilLineIcon,
  sidebar: PanelLeftIcon,
  usage: ChartColumnIcon,
  agents: BotIcon,
  workspace: FolderGit2Icon,
  voice: MicIcon,
  knowledge: BrainIcon,
  system: CpuIcon,
  integrations: PlugIcon,
};

// Merged rows a reasoning selector already covers would only duplicate it in results.
const UNLISTED_BETTER_T3_FEATURES: ReadonlySet<string> = new Set([
  "agent.reasoningWorkingOverlay",
  "agent.reasoningInMessage",
]);

export function attachBetterT3SettingsNavHoverMarker(element: HTMLDivElement | null) {
  if (!element) return;
  return attachHoverMarker(
    element,
    '[data-sidebar="menu-button"]:not([data-active="true"])',
    "bg-sidebar-row-hover",
  );
}

/** The Better T3 features search finds besides the entries the settings pages list themselves. */
export function useBetterT3SettingsSearchItems(
  upstreamItems: ReadonlyArray<SettingsSearchItem>,
): ReadonlyArray<SettingsSearchItem> {
  const translate = useInterfaceTranslator().message;
  const coveredTargets = new Set(upstreamItems.map((item) => item.targetId ?? item.id));
  return buildBetterT3FeatureSearchItems(
    BETTER_T3_FEATURE_REGISTRY.filter(
      (descriptor) =>
        !UNLISTED_BETTER_T3_FEATURES.has(descriptor.id) &&
        descriptor.availability.surfaces.includes(isElectron ? "desktop" : "web"),
    ).map((descriptor) => ({ descriptor })),
    translate,
  ).filter((item) => !coveredTargets.has(item.targetId ?? item.id));
}

/** Every Better T3 page is listed at all times, with no step to unfold them. */
export function BetterT3SettingsNavItems(props: {
  /** Whether the Better T3 page is the open one. */
  readonly active: boolean;
  readonly labelsVisible: boolean;
  readonly onPreload: () => void;
}) {
  const translate = useInterfaceTranslator().message;
  const navigate = useNavigate();
  const activeCategory = useLocation({
    select: (location) =>
      BETTER_T3_SETTINGS_CATEGORY_IDS.find(
        (id) => id === (location.search as { category?: unknown }).category,
      ) ?? BETTER_T3_SETTINGS_CATEGORY_IDS[0],
  });
  const to = "/settings/better-t3";
  return BETTER_T3_SETTINGS_CATEGORY_IDS.map((category) => {
    const Icon = BETTER_T3_CATEGORY_ICONS[category];
    const isActive = props.active && category === activeCategory;
    const label = translate(`settings.betterT3.tab.${category}`);
    return (
      <SidebarMenuItem key={category}>
        <SidebarMenuButton
          data-settings-section={`${to}:${category}`}
          aria-current={isActive ? "page" : undefined}
          isActive={isActive}
          onPointerEnter={props.onPreload}
          onFocus={props.onPreload}
          onClick={() => {
            void navigate({
              to,
              search: { category },
              hash: "",
              replace: true,
              hashScrollIntoView: false,
            });
          }}
        >
          <Icon />
          <span className={cn("truncate", !props.labelsVisible && "max-md:sr-only")}>{label}</span>
        </SidebarMenuButton>
      </SidebarMenuItem>
    );
  });
}
