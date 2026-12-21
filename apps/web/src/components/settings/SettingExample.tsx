import { useGT } from "gt-react";
import { PlayIcon } from "lucide-react";
import { useState, type ReactNode } from "react";

import { Button } from "../ui/button";

// Keep the initial scene still. Only the miniature remounts on a change or replay, never the control.
export function useExampleReplay(value: string | number | boolean) {
  const [run, setRun] = useState({ value, id: 0 });
  if (run.value !== value) setRun({ value, id: run.id + 1 });
  return {
    id: run.id,
    replay: () => setRun({ value, id: run.id + 1 }),
  };
}

export function ExamplePlayButton({ label, replay }: { label: string; replay: () => void }) {
  const gt = useGT();
  return (
    <span className="shrink-0 motion-reduce:hidden">
      <Button
        variant="ghost-muted"
        size="xs"
        aria-label={gt`Play the ${{ setting: label }} example`}
        onClick={replay}
      >
        <PlayIcon />
        {gt`Play`}
      </Button>
    </span>
  );
}

export function SettingExample(props: {
  label: string;
  value: string | number | boolean;
  caption?: string;
  children: ReactNode;
}) {
  const gt = useGT();
  const { id, replay } = useExampleReplay(props.value);
  return (
    <figure className="mx-auto my-3 max-w-md rounded-xl bg-muted/40 p-3">
      <figcaption className="mb-2 flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <span className="text-pretty">{props.caption ?? gt`Example`}</span>
        <ExamplePlayButton label={props.label} replay={replay} />
      </figcaption>
      <div key={id} aria-hidden="true" inert data-example-playing={id > 0} className="text-xs">
        {props.children}
      </div>
    </figure>
  );
}
