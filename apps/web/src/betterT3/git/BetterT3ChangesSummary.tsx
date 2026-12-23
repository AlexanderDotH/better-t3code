import { formatShortDiffCount } from "@t3tools/client-runtime/diff-count";
import { T, useGT } from "gt-react";

import { RollingNumber } from "../../components/RollingNumber";
import { useFormattingLocale } from "../../i18n/I18nProvider";

/** The Changes row's label and counts; the counts take their own line once they no longer fit. */
export function BetterT3ChangesSummary(props: {
  readonly baseLabel: string | null | undefined;
  readonly totals: { readonly insertions: number; readonly deletions: number };
}) {
  const gt = useGT();
  const formattingLocale = useFormattingLocale();
  const { baseLabel, totals } = props;
  return (
    <span className="flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-2">
      <span className="min-w-0 leading-4.5 wrap-anywhere">
        <span className="me-1.5 inline-block">
          <T>Changes</T>
        </span>
        {baseLabel ? (
          <span className="inline-block font-normal text-muted-foreground">{baseLabel}</span>
        ) : null}
      </span>
      <span
        role="group"
        aria-label={gt`${{ additions: totals.insertions }} additions, ${{ deletions: totals.deletions }} deletions`}
        className="flex shrink-0 items-baseline gap-2 font-mono leading-4.5 tabular-nums"
      >
        <span
          aria-hidden="true"
          className={totals.insertions ? "text-diff-addition-foreground" : "text-muted-foreground"}
        >
          +
          <RollingNumber text={formatShortDiffCount(totals.insertions, formattingLocale)} />
        </span>
        <span
          aria-hidden="true"
          className={totals.deletions ? "text-diff-deletion-foreground" : "text-muted-foreground"}
        >
          -
          <RollingNumber text={formatShortDiffCount(totals.deletions, formattingLocale)} />
        </span>
      </span>
    </span>
  );
}
