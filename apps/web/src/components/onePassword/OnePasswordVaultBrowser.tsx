import { useAtomValue } from "@effect/atom-react";
import {
  mergeOnePasswordSearchPages,
  onePasswordVaultStatusView,
} from "@t3tools/client-runtime/one-password-vault";
import {
  ONE_PASSWORD_VAULT_SEARCH_DEFAULT_LIMIT,
  type EnvironmentId,
  type OnePasswordVaultStatus,
} from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { useState } from "react";

import { useInterfaceTranslator } from "~/hooks/useInterfaceTranslator";
import { useEnvironmentSettings } from "~/hooks/useSettings";
import { onePasswordVaultEnvironment } from "~/state/onePasswordVault";
import { useDebouncedValue } from "~/state/queries";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import type { OnePasswordReadItem, OnePasswordReveal } from "./OnePasswordItemDetail";
import {
  OnePasswordVaultBrowserView,
  OnePasswordVaultNotice,
  type OnePasswordVaultFilters,
  type OnePasswordVaultSort,
} from "./OnePasswordVaultBrowserView";
import { useOnePasswordVaultReload } from "./useOnePasswordVaultReload";

const PAGE_SIZE = ONE_PASSWORD_VAULT_SEARCH_DEFAULT_LIMIT;
const SEARCH_DEBOUNCE_MS = 150;

/** One atom over every page loaded so far, so earlier pages stay cached while the next loads. */
const searchPagesAtom = Atom.family((key: string) => {
  const [environmentId, query, vaultId, category, sort, pages] = JSON.parse(key) as [
    EnvironmentId,
    string,
    string | null,
    string | null,
    OnePasswordVaultSort,
    number,
  ];
  const pageAtoms = Array.from({ length: pages }, (_, page) =>
    onePasswordVaultEnvironment.search({
      environmentId,
      // The input is the cache key, so a filter that is off is left out rather than undefined.
      input: {
        ...(query.length > 0 ? { query } : {}),
        ...(vaultId === null ? {} : { vaultId }),
        ...(category === null ? {} : { category }),
        ...(sort === "title" ? {} : { sort }),
        offset: page * PAGE_SIZE,
        limit: PAGE_SIZE,
      },
    }),
  );
  return Atom.make((get) => pageAtoms.map((atom) => get(atom))).pipe(
    Atom.withLabel(`web:one-password-vault:search-pages:${environmentId}:${pages}`),
  );
});

/**
 * The environment's 1Password items, laid out like the 1Password window. Fills its parent, so the
 * caller gives it a height. Outside the settings page it gets `onOpenSettings`: it then links to
 * the integration's settings and reports a failed reload itself, which the settings rows do there.
 */
export function OnePasswordVaultBrowser({
  environmentId,
  onOpenSettings,
}: {
  readonly environmentId: EnvironmentId;
  readonly onOpenSettings?: (() => void) | undefined;
}) {
  const translator = useInterfaceTranslator();
  const translate = translator.message;
  const supported = useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
    (config) => config?.onePasswordVault === true,
  );
  const canManage = useAtomValue(onePasswordVaultEnvironment.reload.permissionAtom(environmentId));
  const enabled = useEnvironmentSettings(environmentId, (all) => all.onePasswordVault.enabled);
  const status = useEnvironmentQuery(
    supported && canManage
      ? onePasswordVaultEnvironment.status({ environmentId, input: {} })
      : null,
  ).data;
  const reload = useOnePasswordVaultReload(environmentId);
  const title = translate("onePasswordVault.title");
  const settingsAction = onOpenSettings ? (
    <Button size="sm" variant="outline" onClick={onOpenSettings}>
      {translate("onePasswordVault.panel.openSettings")}
    </Button>
  ) : null;

  if (!supported) {
    return (
      <OnePasswordVaultNotice
        title={title}
        description={translate("onePasswordVault.unavailable")}
      />
    );
  }
  if (!canManage) {
    return (
      <OnePasswordVaultNotice title={title} description={translate("onePasswordVault.readOnly")}>
        {settingsAction}
      </OnePasswordVaultNotice>
    );
  }
  if (!enabled || status?.state === "disabled") {
    return (
      <OnePasswordVaultNotice
        title={translate("onePasswordVault.panel.disabled.title")}
        description={translate("onePasswordVault.panel.disabled.description")}
      >
        {settingsAction}
      </OnePasswordVaultNotice>
    );
  }
  if (status === null) return null;
  if (status.state !== "ready") {
    const view = onePasswordVaultStatusView(status, translator);
    return (
      <OnePasswordVaultNotice
        title={title}
        description={reload.startFailed ? translate("onePasswordVault.reloadFailed") : view.title}
      >
        <Button
          size="sm"
          disabled={view.busy || reload.starting}
          onClick={() => void reload.start()}
        >
          {translate("onePasswordVault.load")}
        </Button>
      </OnePasswordVaultNotice>
    );
  }
  return <LoadedVaultBrowser environmentId={environmentId} status={status} reload={reload} />;
}

function LoadedVaultBrowser(props: {
  readonly environmentId: EnvironmentId;
  readonly status: Extract<OnePasswordVaultStatus, { state: "ready" }>;
  readonly reload: ReturnType<typeof useOnePasswordVaultReload>;
}) {
  const translator = useInterfaceTranslator();
  const { environmentId, status, reload } = props;
  const [chosen, setChosen] = useState<OnePasswordVaultFilters>({
    query: "",
    vaultId: null,
    category: null,
    // 1Password opens on what changed last.
    sort: "updated",
  });
  // A reload can drop the chosen vault or category; searching it would only ever find nothing.
  const filters: OnePasswordVaultFilters = {
    query: chosen.query,
    vaultId: status.vaults.some((vault) => vault.id === chosen.vaultId) ? chosen.vaultId : null,
    category: status.categories?.some((category) => category.id === chosen.category)
      ? chosen.category
      : null,
    sort: status.categories === undefined ? "title" : chosen.sort,
  };
  const debouncedQuery = useDebouncedValue(filters.query.trim(), SEARCH_DEBOUNCE_MS);
  const search = [environmentId, debouncedQuery, filters.vaultId, filters.category, filters.sort];
  const searchKey = JSON.stringify(search);
  const [pagination, setPagination] = useState({ searchKey, pages: 1 });
  const pages = pagination.searchKey === searchKey ? pagination.pages : 1;
  const pagesKey = JSON.stringify([...search, pages]);
  const results = useAtomValue(searchPagesAtom(pagesKey));
  // The last search that answered stays on screen until the next one does, so typing never blanks the list.
  const answered = results[0] !== undefined && !AsyncResult.isInitial(results[0]);
  const [lastAnswered, setLastAnswered] = useState({ searchKey, pagesKey });
  if (answered && lastAnswered.pagesKey !== pagesKey) setLastAnswered({ searchKey, pagesKey });
  const shown = answered ? { searchKey, pagesKey } : lastAnswered;
  const shownResults = useAtomValue(searchPagesAtom(shown.pagesKey));
  const loaded = shownResults.flatMap((result) => {
    const page = AsyncResult.getOrElse(result, () => null);
    return page === null ? [] : [page];
  });
  const { items, total } = mergeOnePasswordSearchPages(loaded);
  const failed = shownResults.some((result) => result._tag === "Failure");
  const loadMore = () => {
    if (!answered || loaded.length < results.length || items.length >= total) return;
    setPagination({ searchKey, pages: pages + 1 });
  };
  // The detail pane says itself when an item could not be read.
  const readItemCommand = useAtomCommand(onePasswordVaultEnvironment.readItem, {
    reportFailure: false,
  });
  const readItem: OnePasswordReadItem = async (itemId) => {
    const result = await readItemCommand({ environmentId, input: { itemId } });
    return result._tag === "Success" ? result.value : null;
  };
  // A decode defect can quote the revealed value, so no reveal outcome is ever logged.
  const revealField = useAtomCommand(onePasswordVaultEnvironment.reveal, {
    reportFailure: false,
    reportDefect: false,
  });
  const reveal: OnePasswordReveal = async (itemId, fieldId) => {
    const result = await revealField({ environmentId, input: { itemId, fieldId } });
    return result._tag === "Success" ? result.value : null;
  };
  const view = onePasswordVaultStatusView(status, translator);

  return (
    <OnePasswordVaultBrowserView
      itemCount={status.itemCount}
      vaults={status.vaults}
      categories={status.categories}
      filters={filters}
      onFiltersChange={setChosen}
      items={items}
      listState={failed ? "failed" : loaded.length === 0 ? "loading" : "ready"}
      resultsKey={shown.searchKey}
      onEndReached={loadMore}
      revision={status.loadedAt}
      reload={{ busy: view.busy || reload.starting, onReload: () => void reload.start() }}
      notice={
        reload.startFailed
          ? translator.message("onePasswordVault.reloadFailed")
          : status.reloadError === undefined || status.reloading
            ? null
            : view.detail
      }
      readItem={readItem}
      reveal={reveal}
    />
  );
}
