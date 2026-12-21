import { useGT } from "gt-react";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Spinner } from "../ui/spinner";
import { AgentUiMap } from "./AgentUiMap";
import type { AgentUiFileReader } from "./context";
import { dayKey, timelinePoints, timelineRange, type Fix } from "./timeline";

function Timeline({ fixes }: { readonly fixes: readonly Fix[] }) {
  const gt = useGT();
  const first = dayKey(fixes[0]!.at);
  const last = dayKey(fixes.reduce((max, f) => Math.max(max, f.until), 0));
  const [day, setDay] = useState(last);
  const [weekend, setWeekend] = useState(false);
  const { start, end } = timelineRange(day, weekend);
  const lastStart = timelineRange(last, weekend).start;
  const points = timelinePoints(fixes, day, weekend);
  function step(n: number) {
    const date = new Date(start);
    date.setDate(date.getDate() + n * (weekend ? 7 : 1));
    const next = dayKey(date.getTime());
    setDay(next < first ? first : next > last ? last : next);
  }
  const format = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant={!weekend ? "default" : "outline"}
          aria-pressed={!weekend}
          onClick={() => setWeekend(false)}
        >{gt`Day`}</Button>
        <Button
          type="button"
          size="sm"
          variant={weekend ? "default" : "outline"}
          aria-pressed={weekend}
          onClick={() => setWeekend(true)}
        >{gt`Weekend`}</Button>
        <div className="flex items-center gap-1">
          <Button
            type="button"
            size="icon-sm"
            variant="outline"
            aria-label={gt`Previous`}
            disabled={dayKey(start) <= first}
            onClick={() => step(-1)}
          >
            <ChevronLeftIcon />
          </Button>
          <Input
            type="date"
            aria-label={gt`Date`}
            min={first}
            max={last}
            value={day}
            onValueChange={(value) => {
              if (value && value >= first && value <= last) setDay(value);
            }}
          />
          <Button
            type="button"
            size="icon-sm"
            variant="outline"
            aria-label={gt`Next`}
            disabled={start >= lastStart}
            onClick={() => step(1)}
          >
            <ChevronRightIcon />
          </Button>
        </div>
      </div>
      {points.length ? (
        <AgentUiMap points={points} title={format.formatRange(start, end - 1)} />
      ) : (
        <p
          role="status"
          className="text-sm text-muted-foreground"
        >{gt`No locations for this period.`}</p>
      )}
      <p className="text-xs text-muted-foreground">{gt`Timeline only. Times are local to this device. Dense tracks are sampled.`}</p>
    </div>
  );
}

export default function TimelineMap({
  name,
  read,
}: {
  readonly name: string;
  readonly read: AgentUiFileReader;
}) {
  const gt = useGT();
  const [fixes, setFixes] = useState<Fix[] | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- release the file request and parser worker when the preview closes
  useEffect(() => {
    const abort = new AbortController();
    const worker = new Worker(new URL("./timeline.worker.ts", import.meta.url), { type: "module" });
    const done = (data: Fix[] | null) => {
      worker.terminate();
      if (!abort.signal.aborted) setFixes(data ?? []);
    };
    worker.onmessage = (event: MessageEvent<Fix[] | null>) => done(event.data);
    worker.onerror = () => done(null);
    void read(name, abort.signal, 100 * 1024 * 1024).then(
      (blob) => {
        if (abort.signal.aborted) return;
        if (blob.size > 100 * 1024 * 1024) done(null);
        // oxlint-disable-next-line unicorn/require-post-message-target-origin -- dedicated worker, not a window
        else worker.postMessage(blob);
      },
      () => done(null),
    );
    return () => {
      abort.abort();
      worker.terminate();
    };
  }, [name, read]);
  if (fixes === null) return <Spinner size="sm" tone="muted" />;
  return fixes.length ? (
    <Timeline fixes={fixes} />
  ) : (
    <p
      role="alert"
      className="text-sm text-muted-foreground"
    >{gt`Could not read locations. Choose a Google Timeline JSON file up to 100 MB.`}</p>
  );
}
