import type { ExtensionFilters } from "@t3tools/client-runtime/state/extensions";
import type { ExtensionPackage } from "@t3tools/contracts";
import { msg } from "gt-i18n";
import { useMessages } from "../../i18n/messages.ts";
import { ChipRow, FilterMenuChip } from "../../ui/MenuChips.tsx";
import { filterGroup } from "../../ui/NavigationBar.tsx";

export function packageSource(pkg: ExtensionPackage) {
  return pkg.git ? "Git · " + pkg.git.label : pkg.source;
}

function Choice<T extends string>({
  title,
  options,
  value,
  change,
}: {
  readonly title: string;
  readonly options: readonly { label: string; value: T }[];
  readonly value: T;
  readonly change: (value: T) => void;
}) {
  const group = filterGroup(title, options, value, change);
  const selected = options.find((item) => item.value === value);
  const label = !selected || selected.value === "" ? title : selected.label;
  return (
    <FilterMenuChip
      label={label.length > 30 ? label.slice(0, 29) + "…" : label}
      active={options[0]?.value !== value}
      accessibilityTitle={title}
      items={group.items}
      onSelect={group.select}
    />
  );
}

export function CatalogFilters({
  items,
  filters,
  setFilters,
  installedOnly,
}: {
  readonly items: readonly ExtensionPackage[];
  readonly filters: ExtensionFilters;
  readonly setFilters: (next: ExtensionFilters) => void;
  readonly installedOnly?: boolean;
}) {
  const m = useMessages();
  const sources = new Map(items.map((item) => [item.source, packageSource(item)]));
  const categories = new Set(
    items.flatMap((item) => (item.git?.category ? [item.git.category] : [])),
  );
  const tags = new Set(items.flatMap((item) => item.git?.tags ?? []));
  const all = m(msg("All"));
  const options = (set: Set<string>) => [
    { value: "", label: all },
    ...[...set].sort().map((value) => ({ value, label: value })),
  ];
  return (
    <ChipRow inset={0}>
      <Choice
        key="source"
        title={m(msg("Source"))}
        options={[
          { value: "", label: all },
          ...[...sources].map(([value, label]) => ({ value, label })),
        ]}
        value={filters.source ?? ""}
        change={(source) => setFilters({ ...filters, source })}
      />
      {categories.size || filters.category ? (
        <Choice
          key="category"
          title={m(msg("Category"))}
          options={options(categories)}
          value={filters.category ?? ""}
          change={(category) => setFilters({ ...filters, category })}
        />
      ) : null}
      {tags.size || filters.tag ? (
        <Choice
          key="tag"
          title={m(msg("Tags"))}
          options={options(tags)}
          value={filters.tag ?? ""}
          change={(tag) => setFilters({ ...filters, tag })}
        />
      ) : null}
      <Choice
        key="status"
        title={m(msg("Status"))}
        options={[
          { value: "all", label: m(msg("Status")) },
          ...(!installedOnly
            ? [
                { value: "available" as const, label: m(msg("Available")) },
                { value: "installed" as const, label: m(msg("Installed")) },
              ]
            : []),
          { value: "updates", label: m(msg("Updates")) },
        ]}
        value={filters.status ?? "all"}
        change={(status) => setFilters({ ...filters, status })}
      />
      <Choice
        key="sort"
        title={m(msg("Sort by"))}
        options={[
          { value: "relevance", label: m(msg("Relevance")) },
          { value: "name", label: m(msg("Name")) },
          { value: "updates", label: m(msg("Updates")) },
        ]}
        value={filters.sort ?? "relevance"}
        change={(sort) => setFilters({ ...filters, sort })}
      />
    </ChipRow>
  );
}
