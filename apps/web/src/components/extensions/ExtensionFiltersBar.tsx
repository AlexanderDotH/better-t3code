import { useGT } from "gt-react";
import type { ExtensionFilters } from "@t3tools/client-runtime/state/extensions";
import type { ExtensionPackage } from "@t3tools/contracts";
import { NativeSelect } from "../ui/select";
import { extensionSourceName, usePackageSource } from "./ExtensionInfo";

function SourceOption({ pkg }: { pkg: ExtensionPackage }) {
  const source = usePackageSource(extensionSourceName(pkg));
  return <option value={pkg.source}>{source}</option>;
}

export function ExtensionFiltersBar({
  catalog,
  filters,
  change,
  installed,
}: {
  catalog: readonly ExtensionPackage[];
  filters: ExtensionFilters;
  change: (next: ExtensionFilters) => void;
  installed: boolean;
}) {
  const gt = useGT();
  const sources = new Map(catalog.map((pkg) => [pkg.source, pkg]));
  const categories = [
    ...new Set(catalog.flatMap((pkg) => (pkg.git?.category ? [pkg.git.category] : []))),
  ].sort();
  const tags = [...new Set(catalog.flatMap((pkg) => pkg.git?.tags ?? []))].sort();
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
      <NativeSelect
        size="sm"
        aria-label={gt`Source`}
        value={filters.source ?? ""}
        onChange={(event) => change({ ...filters, source: event.target.value })}
      >
        <option value="">{gt`All sources`}</option>
        {[...sources.values()].map((pkg) => (
          <SourceOption key={pkg.source} pkg={pkg} />
        ))}
      </NativeSelect>
      <NativeSelect
        size="sm"
        aria-label={gt`Category`}
        value={filters.category ?? ""}
        onChange={(event) => change({ ...filters, category: event.target.value })}
      >
        <option value="">{gt`All categories`}</option>
        {categories.map((value) => (
          <option key={value} value={value}>
            {value}
          </option>
        ))}
      </NativeSelect>
      <NativeSelect
        size="sm"
        aria-label={gt`Tags`}
        value={filters.tag ?? ""}
        onChange={(event) => change({ ...filters, tag: event.target.value })}
      >
        <option value="">{gt`All tags`}</option>
        {tags.map((value) => (
          <option key={value} value={value}>
            {value}
          </option>
        ))}
      </NativeSelect>
      <NativeSelect
        size="sm"
        aria-label={gt`Status`}
        value={filters.status ?? "all"}
        onChange={(event) =>
          change({
            ...filters,
            status: event.target.value as NonNullable<ExtensionFilters["status"]>,
          })
        }
      >
        <option value="all">{gt`All statuses`}</option>
        {!installed && <option value="installed">{gt`Installed`}</option>}
        {!installed && <option value="available">{gt`Not installed`}</option>}
        <option value="updates">{gt`Update available`}</option>
      </NativeSelect>
      <NativeSelect
        size="sm"
        aria-label={gt`Sort by`}
        value={filters.sort ?? "relevance"}
        onChange={(event) =>
          change({ ...filters, sort: event.target.value as NonNullable<ExtensionFilters["sort"]> })
        }
      >
        <option value="relevance">{gt`Relevance`}</option>
        <option value="name">{gt`Name`}</option>
        <option value="updates">{gt`Updates first`}</option>
      </NativeSelect>
    </div>
  );
}
