import { type ExtensionFilters } from "@t3tools/client-runtime/state/extensions";
import type { ExtensionPackage } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { Pressable, View } from "react-native";
import { Chip } from "../../components/ui/Chip";
import { Menu } from "../../components/ui/Menu";

export function packageSource(pkg: ExtensionPackage) {
  return pkg.git ? "Git · " + pkg.git.label : pkg.source;
}

type FilterOptions<T extends string> = readonly (readonly [T, string])[];

export function Selector<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: FilterOptions<T>;
  onChange: (value: T) => void;
}) {
  const selection = options.find((option) => option[0] === value);
  const selected = value !== options[0]?.[0] && !!selection;
  const title = selected ? selection[1] : label;
  if (options.length < 2) return null;
  return (
    <Menu
      title={label}
      accessibilityLabel={label + " · " + (selection?.[1] ?? label)}
      actions={options.map(([id, text], index) => ({
        id: String(index),
        title: text,
        state: id === value ? "on" : "off",
      }))}
      onPressAction={({ nativeEvent }) => {
        const row = options[Number(nativeEvent.event)];
        if (row) onChange(row[0]);
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label + " · " + (selection?.[1] ?? label)}
      >
        <Chip label={title} selected={selected} trailingIcon="chevron.down" />
      </Pressable>
    </Menu>
  );
}

export function CatalogFilters({
  items,
  filters,
  setFilters,
  installed,
}: {
  items: readonly ExtensionPackage[];
  filters: ExtensionFilters;
  setFilters: (next: ExtensionFilters) => void;
  installed: boolean;
}) {
  const gt = useGT();
  const sources = new Map(items.map((item) => [item.source, packageSource(item)]));
  const categories = new Set(
    items.flatMap((item) => (item.git?.category ? [item.git.category] : [])),
  );
  const tags = new Set(items.flatMap((item) => item.git?.tags ?? []));
  const all = gt`All`;
  const choices = (values: Set<string>): FilterOptions<string> => [
    ["all", all],
    ...[...values].sort().map((v) => [v, v] as const),
  ];
  const statuses: FilterOptions<NonNullable<ExtensionFilters["status"]>> = installed
    ? [
        ["all", all],
        ["updates", gt`Updates`],
      ]
    : [
        ["all", all],
        ["installed", gt`Installed`],
        ["available", gt`Available`],
        ["updates", gt`Updates`],
      ];
  return (
    <View className="flex-row flex-wrap gap-2">
      <Selector
        label={gt`Source`}
        options={[["all", all], ...sources.entries()]}
        value={filters.source ?? "all"}
        onChange={(source) => setFilters({ ...filters, source })}
      />
      <Selector
        label={gt`Category`}
        options={choices(categories)}
        value={filters.category ?? "all"}
        onChange={(category) => setFilters({ ...filters, category })}
      />
      <Selector
        label={gt`Tags`}
        options={choices(tags)}
        value={filters.tag ?? "all"}
        onChange={(tag) => setFilters({ ...filters, tag })}
      />
      <Selector
        label={gt`Status`}
        options={statuses}
        value={filters.status ?? "all"}
        onChange={(status) => setFilters({ ...filters, status })}
      />
      <Selector
        label={gt`Sort by`}
        options={[
          ["relevance", gt`Relevance`],
          ["name", gt`Name`],
          ["updates", gt`Updates`],
        ]}
        value={filters.sort ?? "relevance"}
        onChange={(sort) => setFilters({ ...filters, sort })}
      />
      {Object.values(filters).some((v) => v !== "all" && v !== "relevance") ? (
        <Chip label={gt`Reset`} onPress={() => setFilters({})} />
      ) : null}
    </View>
  );
}
