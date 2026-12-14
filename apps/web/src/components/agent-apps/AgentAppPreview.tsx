import { Renderer } from "@openuidev/react-lang";
import { AppWindowIcon } from "lucide-react";
import { useState } from "react";

import { cn } from "../../lib/utils";
import { createPreviewLibrary } from "../agent-ui/library";
import { RenderErrorBoundary } from "../RenderErrorBoundary";

const previewLibrary = createPreviewLibrary();

/** The app's layout with default values, scaled down to fill its positioned, inert parent. */
export function AgentAppPreview({
  document,
  size = "card",
}: {
  document: string;
  size?: "card" | "thumbnail";
}) {
  const [unavailable, setUnavailable] = useState(false);
  const thumbnail = size === "thumbnail";
  const fallback = (
    <AppWindowIcon className={cn("text-muted-foreground/60", thumbnail ? "size-6" : "size-9")} />
  );
  if (unavailable) return fallback;
  return (
    <RenderErrorBoundary resetKeys={[document]} fallback={fallback}>
      <div
        className={cn(
          "absolute -bottom-1 overflow-hidden border border-border/80 border-b-0 bg-background shadow-md/10 micro:transition-transform micro:micro-duration-200 micro:ease-drawer micro:group-hover/app:-translate-y-1",
          thumbnail ? "inset-x-2.5 top-2.5 rounded-t-md" : "inset-x-5 top-5 rounded-t-lg",
        )}
      >
        <div
          className={cn(
            "origin-top-left p-5 text-start text-foreground",
            thumbnail ? "w-[333%] scale-[0.3]" : "w-[160%] scale-[0.625]",
          )}
        >
          <Renderer
            library={previewLibrary}
            response={document}
            publishObservability={false}
            onParseResult={(result) => setUnavailable(!result?.root)}
          />
        </div>
      </div>
    </RenderErrorBoundary>
  );
}
