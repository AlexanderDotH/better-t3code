import { formatShortDiffCount } from "@t3tools/client-runtime/diff-count";
import { useGT } from "gt-react";
import { memo } from "react";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import { cn } from "~/lib/utils";
import { RollingNumber } from "../RollingNumber";

export const DiffStatLabel = memo(function DiffStatLabel(props: {
  additions: number;
  deletions: number;
  className?: string;
  layout?: "aligned" | "inline";
  rolling?: boolean;
}) {
  const { additions, deletions, className, layout = "aligned", rolling = false } = props;
  const gt = useGT();
  const locale = useFormattingLocale();
  const additionsText = formatShortDiffCount(additions, locale);
  const deletionsText = formatShortDiffCount(deletions, locale);
  return (
    <span
      role="group"
      aria-label={gt`${{ additions }} additions, ${{ deletions }} deletions`}
      className={cn(
        layout === "inline"
          ? "inline-flex items-center gap-1 tabular-nums align-middle"
          : "inline-grid grid-cols-[4ch_4ch] gap-2 text-right tabular-nums align-middle",
        className,
      )}
    >
      <span aria-hidden="true" className="font-mono text-diff-addition-foreground">
        +{rolling ? <RollingNumber text={additionsText} /> : additionsText}
      </span>
      <span aria-hidden="true" className="font-mono text-diff-deletion-foreground">
        -{rolling ? <RollingNumber text={deletionsText} /> : deletionsText}
      </span>
    </span>
  );
});

export function hasNonZeroStat(stat: { additions: number; deletions: number }) {
  return stat.additions !== 0 || stat.deletions !== 0;
}
