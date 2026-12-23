import type { KeybindingRule } from "@t3tools/contracts";

export const BETTER_T3_DEFAULT_KEYBINDINGS: ReadonlyArray<KeybindingRule> = [
  // Off macOS, Ctrl+Shift+V is the system's plain-text paste; macOS uses Option+Shift+Command+V.
  { key: "mod+shift+v", command: "composer.dictation", when: "!terminalFocus && isMac" },
  { key: "mod+alt+k", command: "threadSearch.toggle", when: "!terminalFocus" },
  { key: "mod+alt+m", command: "composer.voiceInput", when: "!terminalFocus && !previewFocus" },
  { key: "mod+alt+v", command: "composer.voiceMode", when: "!terminalFocus" },
];
