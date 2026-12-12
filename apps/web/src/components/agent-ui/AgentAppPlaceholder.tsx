import { useGT } from "gt-react";
import { PanelsTopLeftIcon } from "lucide-react";

export function AgentAppPlaceholder({ failed = false }: { failed?: boolean }) {
  const gt = useGT();
  return (
    <div
      role="status"
      className="my-3 flex max-w-xl items-center gap-3 rounded-2xl border border-border/70 bg-card/60 p-4 text-sm text-muted-foreground"
    >
      <PanelsTopLeftIcon aria-hidden className="size-5" />
      {failed ? gt`This UI could not be shown.` : gt`Building app…`}
    </div>
  );
}
