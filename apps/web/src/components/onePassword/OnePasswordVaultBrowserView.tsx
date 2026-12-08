import {
  onePasswordCategoryLabel,
  onePasswordItemRowsByMonth,
  type OnePasswordItemListRow,
} from "@t3tools/client-runtime/one-password-vault";
import type {
  OnePasswordCategorySummary,
  OnePasswordItemSummary,
  OnePasswordVaultSummary,
} from "@t3tools/contracts";
import { LegendList, type LegendListRef } from "@legendapp/list/react";
import {
  ArrowDownUpIcon,
  ChevronLeftIcon,
  GalleryVerticalEndIcon,
  LayoutGridIcon,
  LockKeyholeIcon,
  SearchIcon,
} from "lucide-react";
import { useRef, useState, type KeyboardEvent, type ReactNode } from "react";

import { useInterfaceTranslator } from "~/hooks/useInterfaceTranslator";
import { useInterfaceLocaleRuntime } from "~/interfaceLanguageRuntime";
import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "../ui/empty";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../ui/input-group";
import { Menu, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "../ui/menu";
import { RefreshIcon } from "../ui/refresh-icon";
import { ScrollArea } from "../ui/scroll-area";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import {
  OnePasswordItemDetail,
  type OnePasswordReadItem,
  type OnePasswordReveal,
} from "./OnePasswordItemDetail";
import { OnePasswordItemIcon, OnePasswordVaultGlyph } from "./OnePasswordItemIcon";

const ROW_HEIGHT_PX = 56;
const ALL = "all";
const SORT_ORDERS = ["title", "updated"] as const;

export type OnePasswordVaultSort = (typeof SORT_ORDERS)[number];

export interface OnePasswordVaultFilters {
  readonly query: string;
  readonly vaultId: string | null;
  readonly category: string | null;
  readonly sort: OnePasswordVaultSort;
}

export interface OnePasswordVaultBrowserViewProps {
  readonly itemCount: number;
  readonly vaults: ReadonlyArray<OnePasswordVaultSummary>;
  /** Absent on a server that can neither filter by category nor sort by change date. */
  readonly categories: ReadonlyArray<OnePasswordCategorySummary> | undefined;
  readonly filters: OnePasswordVaultFilters;
  readonly onFiltersChange: (filters: OnePasswordVaultFilters) => void;
  readonly items: ReadonlyArray<OnePasswordItemSummary>;
  readonly listState: "loading" | "failed" | "ready";
  /** Changes with the filters, so a new result list starts at its top. */
  readonly resultsKey: string;
  readonly onEndReached: () => void;
  /** Changes when the server loads the items again, so an open item reads its values again. */
  readonly revision: number;
  readonly reload: { readonly busy: boolean; readonly onReload: () => void } | null;
  /** A problem with the last load that the items on screen survived. */
  readonly notice: string | null;
  readonly readItem: OnePasswordReadItem;
  readonly reveal: OnePasswordReveal;
}

/**
 * The 1Password window: vaults, items, and the open item side by side. Narrower containers fold
 * the vaults into a picker, then show the list and the open item one at a time.
 */
export function OnePasswordVaultBrowserView(props: OnePasswordVaultBrowserViewProps) {
  const translator = useInterfaceTranslator();
  const translate = translator.message;
  const locale = useInterfaceLocaleRuntime().locale;
  const { filters, items } = props;
  const [selected, setSelected] = useState<OnePasswordItemSummary | null>(null);
  // A reload replaces the summaries, so the open item follows its id.
  const current =
    selected === null ? null : (items.find((item) => item.id === selected.id) ?? selected);
  const listRef = useRef<LegendListRef | null>(null);
  const detailRef = useRef<HTMLElement | null>(null);
  const rows: ReadonlyArray<OnePasswordItemListRow> =
    filters.sort === "updated"
      ? onePasswordItemRowsByMonth(items, locale)
      : items.map((item) => ({ kind: "item", key: item.id, item }));
  const setFilters = (patch: Partial<OnePasswordVaultFilters>) =>
    props.onFiltersChange({ ...filters, ...patch });
  const vault = props.vaults.find((candidate) => candidate.id === filters.vaultId) ?? null;
  const allItemsLabel = translate("onePasswordVault.nav.allItems");
  const searchLabel = translate("onePasswordVault.browser.search");
  const reloadLabel = translate("onePasswordVault.reload");

  const moveSelection = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    // One pane at a time: the next item would replace the list the keys are moving through.
    if (detailRef.current?.offsetParent === null) return;
    const index = current === null ? -1 : items.findIndex((item) => item.id === current.id);
    const next = items[event.key === "ArrowDown" ? index + 1 : Math.max(index - 1, 0)];
    if (next === undefined || next.id === current?.id) return;
    event.preventDefault();
    setSelected(next);
    const rowIndex = rows.findIndex((row) => row.kind === "item" && row.item.id === next.id);
    const element = listRef.current?.getState?.().elementAtIndex(rowIndex);
    if (element instanceof HTMLElement) {
      element.scrollIntoView({ block: "nearest" });
      element.querySelector("button")?.focus({ preventScroll: true });
      return;
    }
    void listRef.current?.scrollIndexIntoView?.({ index: rowIndex, animated: false });
  };

  return (
    <div className="@container/vault flex size-full min-h-0 min-w-0 flex-col overflow-hidden bg-background text-foreground">
      <div className="flex h-11 shrink-0 items-center gap-2 border-b border-border/70 px-2.5">
        <InputGroup className="min-w-0 flex-1">
          <InputGroupAddon>
            <SearchIcon aria-hidden className="size-3.5" />
          </InputGroupAddon>
          <InputGroupInput
            type="search"
            size="sm"
            value={filters.query}
            maxLength={200}
            placeholder={searchLabel}
            aria-label={searchLabel}
            onChange={(event) => setFilters({ query: event.currentTarget.value })}
          />
        </InputGroup>
        {props.reload === null ? null : (
          <Button
            size="sm"
            variant="outline"
            aria-label={reloadLabel}
            disabled={props.reload.busy}
            onClick={props.reload.onReload}
          >
            <RefreshIcon refreshing={props.reload.busy} />
            <span className="hidden @2xl/vault:inline">{reloadLabel}</span>
          </Button>
        )}
      </div>
      {props.notice === null ? null : (
        <p className="shrink-0 border-b border-border/70 px-3.5 py-1.5 text-xs text-destructive-foreground">
          {props.notice}
        </p>
      )}

      <div className="flex min-h-0 flex-1">
        <nav
          aria-label={translate("onePasswordVault.nav.vaults")}
          className="hidden w-48 shrink-0 border-e border-border/70 bg-muted/40 @min-[50rem]/vault:block @5xl/vault:w-56"
        >
          <ScrollArea>
            <div className="flex flex-col gap-0.5 p-2">
              <VaultNavRow
                icon={<GalleryVerticalEndIcon />}
                label={allItemsLabel}
                count={translator.number(props.itemCount)}
                selected={vault === null}
                onSelect={() => setFilters({ vaultId: null })}
              />
              <div className="px-2 pt-4 pb-1 text-2xs font-semibold tracking-wide text-muted-foreground uppercase">
                {translate("onePasswordVault.nav.vaults")}
              </div>
              {props.vaults.map((candidate) => (
                <VaultNavRow
                  key={candidate.id}
                  icon={<OnePasswordVaultGlyph />}
                  label={candidate.name}
                  count={translator.number(candidate.itemCount)}
                  selected={candidate.id === vault?.id}
                  onSelect={() => setFilters({ vaultId: candidate.id })}
                />
              ))}
            </div>
          </ScrollArea>
        </nav>

        <section
          aria-label={translate("onePasswordVault.browser.title")}
          className={cn(
            "min-w-0 flex-1 flex-col border-border/70 @2xl/vault:flex @2xl/vault:w-72 @2xl/vault:flex-none @2xl/vault:border-e @5xl/vault:w-80",
            current === null ? "flex" : "hidden",
          )}
        >
          <div className="flex shrink-0 px-1.5 pt-1.5 @min-[50rem]/vault:hidden">
            <Select
              value={vault?.id ?? ALL}
              onValueChange={(next) =>
                setFilters({ vaultId: typeof next === "string" && next !== ALL ? next : null })
              }
            >
              <SelectTrigger
                size="sm"
                variant="ghost"
                aria-label={translate("onePasswordVault.web.vault.label")}
              >
                <LockKeyholeIcon aria-hidden />
                <SelectValue>
                  {vault === null ? translate("onePasswordVault.vault.all") : vault.name}
                </SelectValue>
              </SelectTrigger>
              <SelectPopup>
                <SelectItem value={ALL}>{translate("onePasswordVault.vault.all")}</SelectItem>
                {props.vaults.map((candidate) => (
                  <SelectItem key={candidate.id} value={candidate.id}>
                    {translate("onePasswordVault.vault.option", {
                      name: candidate.name,
                      count: candidate.itemCount,
                    })}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </div>
          {props.categories === undefined ? null : (
            <div className="flex h-10 shrink-0 items-center gap-1 px-1.5">
              <CategorySelect
                categories={props.categories}
                value={filters.category}
                onChange={(category) => setFilters({ category })}
              />
              <div className="ms-auto flex shrink-0">
                <SortMenu value={filters.sort} onChange={(sort) => setFilters({ sort })} />
              </div>
            </div>
          )}
          {props.listState === "failed" ? (
            <p className="shrink-0 px-3.5 py-1.5 text-xs text-destructive-foreground">
              {translate("onePasswordVault.searchFailed")}
            </p>
          ) : null}
          {items.length === 0 ? (
            props.listState === "ready" ? (
              <p className="px-3.5 py-6 text-center text-sm text-muted-foreground">
                {translate("onePasswordVault.empty.noMatches")}
              </p>
            ) : null
          ) : (
            <div className="flex min-h-0 flex-1 flex-col" onKeyDown={moveSelection}>
              <LegendList<OnePasswordItemListRow>
                key={props.resultsKey}
                ref={listRef}
                data={rows}
                keyExtractor={(row) => row.key}
                getItemType={(row) => row.kind}
                extraData={current?.id ?? null}
                renderItem={({ item: row }) =>
                  row.kind === "month" ? (
                    <div className="px-2 pt-4 pb-1.5 text-2xs font-semibold tracking-wide text-muted-foreground uppercase">
                      {row.label ?? translate("onePasswordVault.list.undated")}
                    </div>
                  ) : (
                    <VaultItemRow
                      item={row.item}
                      selected={row.item.id === current?.id}
                      onSelect={setSelected}
                    />
                  )
                }
                estimatedItemSize={ROW_HEIGHT_PX}
                recycleItems
                drawDistance={ROW_HEIGHT_PX * 8}
                onEndReached={props.onEndReached}
                onEndReachedThreshold={0.5}
                className="min-h-0 flex-1 overscroll-contain px-1.5 pb-1.5"
              />
            </div>
          )}
        </section>

        <section
          ref={detailRef}
          className={cn(
            "min-w-0 flex-1 flex-col @2xl/vault:flex",
            current === null ? "hidden" : "flex",
          )}
        >
          {current === null ? (
            <Empty>
              <EmptyMedia variant="icon">
                <LockKeyholeIcon />
              </EmptyMedia>
              <EmptyDescription>{translate("onePasswordVault.detail.empty")}</EmptyDescription>
            </Empty>
          ) : (
            <>
              <div className="flex h-10 shrink-0 items-center border-b border-border/70 px-1.5 @2xl/vault:hidden">
                <Button size="sm" variant="ghost" onClick={() => setSelected(null)}>
                  <ChevronLeftIcon />
                  {translate("onePasswordVault.detail.back")}
                </Button>
              </div>
              <div className="min-h-0 flex-1">
                <OnePasswordItemDetail
                  key={`${current.id}:${props.revision}`}
                  item={current}
                  readItem={props.readItem}
                  reveal={props.reveal}
                />
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}

/** What the browser shows in place of its panes while there are no items to browse. */
export function OnePasswordVaultNotice(props: {
  readonly title: string;
  readonly description?: string | null;
  readonly children?: ReactNode;
}) {
  return (
    <Empty size="compact">
      <EmptyMedia variant="icon">
        <LockKeyholeIcon />
      </EmptyMedia>
      <EmptyHeader>
        <EmptyTitle>{props.title}</EmptyTitle>
        {props.description ? <EmptyDescription>{props.description}</EmptyDescription> : null}
      </EmptyHeader>
      {props.children ? <EmptyContent>{props.children}</EmptyContent> : null}
    </Empty>
  );
}

function VaultNavRow(props: {
  readonly icon: ReactNode;
  readonly label: string;
  readonly count: string;
  readonly selected: boolean;
  readonly onSelect: () => void;
}) {
  return (
    <button
      type="button"
      aria-current={props.selected ? "true" : undefined}
      onClick={props.onSelect}
      className={cn(
        "flex h-8 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring [&>svg]:size-4 [&>svg]:shrink-0",
        props.selected
          ? "bg-foreground/8 font-medium text-foreground"
          : "text-foreground/80 hover:bg-foreground/4 [&>svg]:text-muted-foreground",
      )}
    >
      {props.icon}
      <span className="min-w-0 flex-1 truncate">{props.label}</span>
      <span className="shrink-0 text-xs font-normal text-muted-foreground tabular-nums">
        {props.count}
      </span>
    </button>
  );
}

function VaultItemRow(props: {
  readonly item: OnePasswordItemSummary;
  readonly selected: boolean;
  readonly onSelect: (item: OnePasswordItemSummary) => void;
}) {
  const translate = useInterfaceTranslator().message;
  const { item } = props;
  return (
    <button
      type="button"
      aria-current={props.selected ? "true" : undefined}
      onClick={() => props.onSelect(item)}
      className={cn(
        "flex h-14 w-full cursor-pointer items-center gap-3 rounded-lg px-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        props.selected ? "bg-foreground/8" : "hover:bg-foreground/4",
      )}
    >
      <OnePasswordItemIcon item={item} />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-sm leading-5 font-medium text-foreground">{item.title}</span>
        {item.username === undefined ? (
          <span className="flex h-4 items-center">
            <span aria-hidden className="h-px w-3 bg-muted-foreground" />
            <span className="sr-only">{translate("onePasswordVault.item.noUsername")}</span>
          </span>
        ) : (
          <span className="truncate text-xs leading-4 text-muted-foreground">{item.username}</span>
        )}
      </span>
    </button>
  );
}

function CategorySelect(props: {
  readonly categories: ReadonlyArray<OnePasswordCategorySummary>;
  readonly value: string | null;
  readonly onChange: (category: string | null) => void;
}) {
  const translator = useInterfaceTranslator();
  const translate = translator.message;
  // An item value of "" would read as no selection, and `op` can report a category without a name.
  const optionValue = (category: string) => `category:${category}`;
  return (
    <Select
      value={props.value === null ? ALL : optionValue(props.value)}
      onValueChange={(next) => {
        if (typeof next !== "string") return;
        props.onChange(next === ALL ? null : next.slice(optionValue("").length));
      }}
    >
      <SelectTrigger
        size="sm"
        variant="ghost"
        aria-label={translate("onePasswordVault.category.label")}
      >
        <LayoutGridIcon aria-hidden />
        <SelectValue>
          {props.value === null
            ? translate("onePasswordVault.category.all")
            : onePasswordCategoryLabel(props.value, translator)}
        </SelectValue>
      </SelectTrigger>
      <SelectPopup>
        <SelectItem value={ALL}>{translate("onePasswordVault.category.all")}</SelectItem>
        {props.categories.map((category) => (
          <SelectItem key={category.id} value={optionValue(category.id)}>
            {translate("onePasswordVault.vault.option", {
              name: onePasswordCategoryLabel(category.id, translator),
              count: category.itemCount,
            })}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}

function SortMenu(props: {
  readonly value: OnePasswordVaultSort;
  readonly onChange: (sort: OnePasswordVaultSort) => void;
}) {
  const translate = useInterfaceTranslator().message;
  const label = translate("onePasswordVault.sort.label");
  return (
    <Menu>
      <Tooltip>
        <TooltipTrigger
          render={
            <MenuTrigger
              render={<Button size="icon-xs" variant="ghost-muted" aria-label={label} />}
            />
          }
        >
          <ArrowDownUpIcon />
        </TooltipTrigger>
        <TooltipPopup side="top">{label}</TooltipPopup>
      </Tooltip>
      <MenuPopup align="end" side="bottom">
        <MenuRadioGroup
          value={props.value}
          onValueChange={(next) => {
            const sort = SORT_ORDERS.find((candidate) => candidate === next);
            if (sort !== undefined) props.onChange(sort);
          }}
        >
          {SORT_ORDERS.map((sort) => (
            <MenuRadioItem key={sort} value={sort}>
              {translate(`onePasswordVault.sort.${sort}`)}
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  );
}
