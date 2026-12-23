import { describe, expect, it } from "vite-plus/test";

import { commandDetailText, commandPreviewText } from "../work-log/commandLabel.ts";

it("summarizes only a long environment prefix, keeping actual commands in the preview", () => {
  const prefix = 'D=/tmp/example; export PATH="$D/bin:$HOME/bin:$PATH"; unset DEBUG; ';
  expect(commandPreviewText(prefix + 'rg "a;b" src | head')).toBe('… rg "a;b" src | head');
  for (const command of [
    "MODE=dev npm run prepare; " + prefix + "npm test",
    "X=$(date); " + prefix + "date",
  ]) {
    expect(commandPreviewText(command)).toBe(command);
  }
});

describe("commandDetailText", () => {
  it("breaks shell chains between statements, preserving pipes, quoted text and substitutions", () => {
    const script = 'export LANG=C; rg "a; b" src | head -5; echo "$(printf x; printf y)"';
    expect(commandDetailText(`/bin/zsh -lc '${script}'`)).toBe(
      'export LANG=C;\nrg "a; b" src | head -5;\necho "$(printf x; printf y)"',
    );
  });

  it.each(["cat <<EOF\nabc; def\nEOF", "echo a\\; b", "pwsh -Command 'Get-Item a; Get-Item b'"])(
    "leaves %s intact",
    (script) => expect(commandDetailText(script)).toBe(script),
  );
});
