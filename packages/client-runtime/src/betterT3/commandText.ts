import type {
  commandDisplayText,
  commandHighlightLanguage,
  withVisibleControlCharacters,
} from "../work-log/commandLabel.ts";

export function betterT3CommandText(shell: {
  readonly splitFirstShellCommand: (command: string) => {
    readonly firstCommand: string;
    readonly separator: string | null;
    readonly remainingCommand: string | null;
  };
  readonly tokenizeShellCommand: (command: string) => ReadonlyArray<string> | null;
  readonly commandDisplayText: typeof commandDisplayText;
  readonly commandHighlightLanguage: typeof commandHighlightLanguage;
  readonly withVisibleControlCharacters: typeof withVisibleControlCharacters;
  readonly maxSegments: number;
}) {
  const {
    splitFirstShellCommand,
    tokenizeShellCommand,
    commandDisplayText,
    commandHighlightLanguage,
    withVisibleControlCharacters,
    maxSegments,
  } = shell;

  /** Leave room for the first command in a one-line label after a long environment setup. */
  function commandPreviewText(label: string): string {
    if (
      label.length < 64 ||
      label.length > 16_384 ||
      !/^(?:export |unset |[a-zA-Z_]\w*=)/u.test(label)
    ) {
      return label;
    }
    let rest = label;
    for (let index = 0; index < maxSegments; index++) {
      const { firstCommand, separator, remainingCommand } = splitFirstShellCommand(rest);
      if (!remainingCommand || separator !== ";" || /[<>#`]|\$\(/u.test(firstCommand)) break;
      const tokens = tokenizeShellCommand(firstCommand);
      if (!tokens?.length) break;
      const unset = tokens[0] === "unset";
      const assignments = unset || tokens[0] === "export" ? tokens.slice(1) : tokens;
      const pattern = unset ? /^[A-Za-z_]\w*$/u : /^[A-Za-z_]\w*=/u;
      if (!assignments.length || !assignments.every((token) => pattern.test(token))) break;
      rest = remainingCommand;
    }
    return label.length - rest.length >= 40 ? `… ${rest}` : label;
  }

  /** Display only. Keep the original invocation for copying and inspecting shell flags. */
  function commandDetailText(command: string): string {
    const raw = command.trim();
    if (raw.length > 16_384 || commandHighlightLanguage(raw) !== "shellscript") {
      return withVisibleControlCharacters(raw);
    }
    const script = commandDisplayText(raw);
    if (!script.includes(";") || script.includes("\n") || script.includes("<<")) return script;

    // Use the shell scanner for boundaries, but slice the original so comments, quotes and
    // pipeline operators are kept. Never split the two semicolons closing a case arm.
    let rest = script;
    let start = 0;
    const lines: string[] = [];
    for (let i = 0; i < maxSegments; i++) {
      const { separator, remainingCommand } = splitFirstShellCommand(rest);
      if (!separator || !remainingCommand) break;
      const end = script.length - remainingCommand.length;
      if (
        separator === ";" &&
        !remainingCommand.startsWith(";") &&
        /;[ \t]+$/u.test(script.slice(start, end))
      ) {
        lines.push(script.slice(start, end).trimEnd());
        start = end;
      }
      rest = remainingCommand;
    }
    lines.push(script.slice(start));
    return lines.join("\n");
  }

  return { commandPreviewText, commandDetailText };
}
