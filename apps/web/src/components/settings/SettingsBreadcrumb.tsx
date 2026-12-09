import { msg, useGT, useMessages } from "gt-react";
import { useLocation } from "@tanstack/react-router";
import { BETTER_T3_SETTINGS_CATEGORY_IDS } from "@t3tools/client-runtime/better-t3-settings-layout";
import { useInterfaceTranslator } from "../../hooks/useInterfaceTranslator";

import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
} from "../WorkspaceBreadcrumb";
import { SETTINGS_SECTION_LABELS } from "./settingsSearch";

const SETTINGS_LABEL = msg("Settings");

const SETTINGS_BREADCRUMB_LABELS: Readonly<Record<string, string>> = {
  ...SETTINGS_SECTION_LABELS,
  "/settings/diagnostics": msg("Diagnostics"),
  "/settings/open-source-licenses": msg("Open source licenses"),
};

function settingsBreadcrumbLabel(pathname: string): string | null {
  const normalizedPathname = pathname.replace(/\/+$/, "") || "/";
  return SETTINGS_BREADCRUMB_LABELS[normalizedPathname] ?? null;
}

export function SettingsBreadcrumb({ pathname }: { pathname: string }) {
  const gt = useGT();
  const m = useMessages();
  const translate = useInterfaceTranslator().message;
  const sectionLabel = settingsBreadcrumbLabel(pathname);
  const search: { readonly category?: unknown } = useLocation({
    select: (location) => location.search,
  });
  const requestedCategory = search.category;
  const category =
    pathname === "/settings/better-t3"
      ? BETTER_T3_SETTINGS_CATEGORY_IDS.find((id) => id === requestedCategory)
      : undefined;

  return (
    <WorkspaceBreadcrumb ariaLabel={gt`Settings breadcrumb`}>
      {sectionLabel ? (
        <>
          <WorkspaceBreadcrumbItem>{m(SETTINGS_LABEL)}</WorkspaceBreadcrumbItem>
          <WorkspaceBreadcrumbSeparator />
        </>
      ) : null}
      <WorkspaceBreadcrumbItem current={!category} className="truncate">
        {m(sectionLabel ?? SETTINGS_LABEL)}
      </WorkspaceBreadcrumbItem>
      {category ? (
        <>
          <WorkspaceBreadcrumbSeparator />
          <WorkspaceBreadcrumbItem current className="truncate">
            {translate(`settings.betterT3.tab.${category}`)}
          </WorkspaceBreadcrumbItem>
        </>
      ) : null}
    </WorkspaceBreadcrumb>
  );
}
