import {
  commandDetailText,
  withVisibleControlCharacters,
} from "@t3tools/client-runtime/work-log/command-label";
import { T, useGT, Var } from "gt-react";
import {
  AlignLeftIcon,
  BracesIcon,
  CheckIcon,
  CodeXmlIcon,
  TerminalIcon,
  WrapTextIcon,
} from "lucide-react";
import { useState, type ReactNode } from "react";

import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { fileToolResultFrameClassName, fileToolResultTextClassName } from "./FileToolResult";
import { MessageCopyButton } from "./MessageCopyButton";
import { ShellCommandBlock } from "./ShellCommandBlock";

const header =
  "flex min-h-8 items-center gap-1.5 px-3 text-xs font-medium text-muted-foreground select-none";
const body = cn(
  fileToolResultTextClassName,
  "min-w-0 cursor-text whitespace-pre-wrap wrap-anywhere px-3 pb-2.5",
);

function CommandSection({ command }: { command: string }) {
  const gt = useGT();
  const [original, setOriginal] = useState(false);
  const script = commandDetailText(command);
  const label = original ? gt`Show formatted command` : gt`Show original command`;
  return (
    <div>
      <div className={header}>
        <TerminalIcon aria-hidden className="size-3.5" />
        <span className="flex-1">{gt`Command`}</span>
        {script !== withVisibleControlCharacters(command.trim()) && (
          <SharedTooltipTrigger
            label={label}
            render={
              <Button
                type="button"
                variant="ghost-muted"
                size="icon-xs"
                aria-label={label}
                aria-pressed={original}
                onClick={() => setOriginal(!original)}
              />
            }
          >
            {original ? (
              <WrapTextIcon className="size-3.5" />
            ) : (
              <CodeXmlIcon className="size-3.5" />
            )}
          </SharedTooltipTrigger>
        )}
        <MessageCopyButton text={command} label={gt`Copy command`} size="icon-xs" variant="ghost" />
      </div>
      <div className={cn(body, "max-h-64 overflow-auto overscroll-x-contain")} dir="ltr">
        <ShellCommandBlock command={original ? command : script} />
      </div>
    </div>
  );
}

export function ToolCallPanel({
  command,
  args,
  output,
  exitCode,
}: {
  command?: string | undefined;
  args: ReactNode;
  output: ReactNode;
  exitCode?: number | undefined;
}) {
  const gt = useGT();
  return (
    <div
      data-tool-call-panel=""
      className={cn(fileToolResultFrameClassName, "min-w-0 divide-y divide-border/60")}
    >
      {command && <CommandSection command={command} />}
      {args && (
        <div>
          <div className={header}>
            <BracesIcon aria-hidden className="size-3.5" />
            {gt`Arguments`}
          </div>
          <div
            className={cn(body, "max-h-64 overflow-auto overscroll-x-contain text-foreground/90")}
            dir="ltr"
          >
            {args}
          </div>
        </div>
      )}
      {output || exitCode !== undefined ? (
        <div>
          <div className={header}>
            <AlignLeftIcon aria-hidden className="size-3.5" />
            <span className="flex-1">{gt`Output`}</span>
            {exitCode !== undefined && (
              <span
                className={cn(
                  "inline-flex items-center gap-1 font-mono text-2xs tabular-nums",
                  exitCode !== 0 && "text-destructive",
                )}
              >
                {exitCode === 0 && <CheckIcon aria-hidden className="size-3 text-diff-addition" />}
                <T>
                  exit <Var>{exitCode}</Var>
                </T>
              </span>
            )}
          </div>
          {output && (
            <div dir="ltr" className={cn(body, "space-y-1.5 [&>*]:overscroll-x-contain")}>
              {output}
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}
