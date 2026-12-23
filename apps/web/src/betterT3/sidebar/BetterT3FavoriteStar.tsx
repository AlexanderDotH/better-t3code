import { StarIcon } from "lucide-react";

import { SharedTooltipTrigger } from "../../components/ui/shared-tooltip";
import { useInterfaceTranslator } from "../../hooks/useInterfaceTranslator";
import { cn } from "../../lib/utils";

/**
 * Boring mode shows a pin as a favorite. The star ends the status slot, after the hover
 * controls, so it never moves when hover swaps the time for them.
 */
export function BetterT3FavoriteStar(props: {
  readonly threadId: string;
  readonly isPinned: boolean;
  readonly onToggle: () => void;
}) {
  const translator = useInterfaceTranslator();
  const favoriteLabel = translator.message(
    props.isPinned ? "sidebar.classic.removeFavorite" : "sidebar.classic.addFavorite",
  );
  return (
    <SharedTooltipTrigger
      side="right"
      render={
        <button
          type="button"
          aria-label={favoriteLabel}
          aria-pressed={props.isPinned}
          data-testid={`sidebar-favorite-${props.threadId}`}
          // A press that drifts must not start a row drag, which would swallow the click.
          onPointerDown={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            event.preventDefault();
            props.onToggle();
          }}
          className={cn(
            "-mr-1.5 inline-flex shrink-0 cursor-pointer items-center self-stretch rounded-md px-1.5 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
            props.isPinned
              ? "text-warning"
              : "pointer-events-none absolute inset-y-0 right-0 text-muted-foreground opacity-0 transition-opacity hover:text-foreground focus-visible:pointer-events-auto focus-visible:static focus-visible:opacity-100 group-any-hover/sidebar-row:pointer-events-auto group-any-hover/sidebar-row:static group-any-hover/sidebar-row:opacity-100",
          )}
        />
      }
      label={favoriteLabel}
    >
      <StarIcon aria-hidden className={cn("size-3.5 shrink-0", props.isPinned && "fill-current")} />
    </SharedTooltipTrigger>
  );
}
