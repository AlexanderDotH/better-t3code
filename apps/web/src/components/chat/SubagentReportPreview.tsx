import { subagentReportParts } from "@t3tools/client-runtime/state/subagent-display";
import { cn } from "~/lib/utils";
import { MiddleTruncate } from "../ui/middle-truncate";

export function renderSubagentReportPreview(
  source: string | null | undefined,
  options?: { multiline?: boolean; plainText?: boolean },
) {
  if (!source) return null;
  const parts: ReturnType<typeof subagentReportParts> = options?.plainText
    ? [{ text: source }]
    : subagentReportParts(source);
  if (!parts.length) return null;
  const single = parts.length === 1 ? parts[0] : undefined;
  if (single?.text.includes("/") && !single.text.includes(" ")) {
    return <MiddleTruncate value={single.text} showTitle={false} className="flex" />;
  }
  return (
    <span className={options?.multiline ? "min-w-0 line-clamp-3 wrap-anywhere" : "block truncate"}>
      {parts.map((part, index) => {
        if (!part.code && !part.strong && !part.emphasis && !part.deleted) return part.text;
        const Tag = part.code ? "code" : part.strong ? "strong" : part.emphasis ? "em" : "span";
        return (
          <Tag
            // oxlint-disable-next-line react/no-array-index-key -- A preview is an immutable sequence of inline text fragments.
            key={index}
            className={cn(
              part.strong && "font-semibold",
              part.emphasis && "italic",
              part.deleted && "line-through",
              part.code && "font-mono",
            )}
          >
            {part.text}
          </Tag>
        );
      })}
    </span>
  );
}
