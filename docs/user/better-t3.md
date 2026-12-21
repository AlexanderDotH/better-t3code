# Better T3 settings

Open **Settings → Better T3** to choose optional agent workflows, chat presentation, workspace
features, speech, and resource limits. The page shows which features the selected environment
supports and links to their detailed settings.

Device settings affect the client you are using. Environment settings affect work on the selected
server and are shared with its connected clients. Select the intended environment before changing
those settings. A disconnected or read-only environment can still be inspected, but its settings
cannot be changed here.

Some features depend on another feature being enabled. Enable the indicated dependency first.
Turning a feature off does not remove its saved conversations or project data.

## Share MCP servers and skills

In **Settings**, choose **Integrations** under **Better T3**. Select an environment and find
**MCP and skills**. Changes apply across the environment. See [MCP servers](./mcp-servers.md) for
importing a server and choosing which accounts get it.

On the **Skills** tab, drag a skill from **Only in T3** to **All providers**. On mobile, tap the
skill and choose **All providers**. T3 moves the folder to `~/.agents/skills` on the environment
host and links it into T3 and the supported providers’ skill folders. Edits affect the shared copy.

Drag from **All providers** to an account to make an independent copy. T3 keeps the copy outside the shared folder.
Open a card to select several providers. T3 removes only links it created and stops if a different
skill has the same name. Providers that read the shared folder directly can still discover the original.
Codex, Claude and OpenCode support filtering by skill name in T3 sessions, including when accounts share a folder.

## Sidebar icons

On web and desktop, open **Settings**, choose **Better T3**, then open **Sidebar**.
Use **Sidebar icons** to show or hide Pull requests, Issues, Usage, Apps and Extensions on this device.
Settings stays visible. Hiding an icon leaves its command palette entry and keyboard shortcuts available.

## Suppress Errors and Warnings

On web and desktop, enable **Settings → Better T3 → General → Suppress Errors and Warnings**
to hide error and warning messages, including provider status banners, slow-request notices, and
reconnect-failure notices. Provider availability and connection state are unchanged. This device
setting is off by default; turn it off to show future messages again.

## Chat extensions

Open **Extensions** next to **Apps** on web or desktop. On mobile, open **Extensions** in settings.
Choose the environment that holds the project. Install from npm, a team catalog or a local package.
In a saved chat, open **Chat extensions** in the header to activate or deactivate a package.

This applies to the whole project: its existing chats and every chat that starts later, including
scheduled ones. Subagents run without extensions, and other projects stay inactive until you enable
the package there. Packages you enabled in single chats in an earlier version now cover the projects
those chats belong to.

Only enable packages you trust. They run with the server user's system access.
Updating a package deactivates it in every project and chat until you approve the new version.
Uninstalling deactivates it everywhere too.

### Git stores

In **Extensions**, open **Sources** to connect Git repositories over HTTPS or SSH.
Git uses the credentials on the selected server. Leave the branch blank to follow the default branch.
The store checks for changes hourly and keeps the last successful catalog if a repository goes offline.

Use the source, category, tag and status filters to narrow the results. With Git sources,
the search starts in private mode. Enable **Include npm** to send the search text to npm.
Check the source before installation. Switching sources resets settings and deactivates the package
in every project and chat.

### Strivion

Install Strivion from your Git store or a local archive. Install the CLI separately on the project server.
Run `strivion doctor` in the worktree and check that `.dev-governance/binding.md` exists.

The story follows the branch. Select the story in the chat header to search Jira, pin another story,
unlink it or resume following the branch. The panel shows G1 through G4, required evidence and the
next step. Local gate changes appear automatically. Refresh the story to synchronise Jira approvals.

Choose **Run G3** to record the checks for the current commit. Running checks alone leaves G3 open.
Review the proposed command and the consequences for Jira and Confluence before approving a write.
The named reviewer can approve G1, G2 and G4 in the panel, in a terminal or in Jira.
The agent receives a short story and gate summary with ordinary messages.

Choose **Approve G4** to preview the review report. If the report is missing, Strivion sends the
story, plan, G3 results and committed changes to the T3 text model to draft one. Open major
findings block approval of the draft. Check the report and your name, then confirm the action.
Strivion saves the new report in the project's review folder and records G4. It preserves existing reports.

### Context Pack

Context Pack tells each chat which repositories, documents and Jira project belong together, so that
short prompts need less explaining. Install it from your Git store or a local archive and enable it
in the projects that should use it.

It reads `~/.t3/context/projects.json` on the project server. Create the file yourself or ask an agent to
maintain it:

```json
{
  "jiraEnv": "~/Projects/tools/.env",
  "sources": ["Team wiki: https://wiki.example.com"],
  "projects": [
    {
      "path": "~/Projects/shop",
      "about": "Web shop for spare parts",
      "jira": "SHOP",
      "knowledge": [
        { "path": "~/Projects/shop-docs", "start": "README.md", "has": "Contacts, decisions" }
      ],
      "related": ["~/Projects/shop-deployment"]
    }
  ]
}
```

Only `path` is required. A project in a folder above the repositories gets the list of all of them.
Set `jiraEnv` to a file with `JIRA_BASE_URL`, `JIRA_EMAIL` and `JIRA_API_TOKEN` to include the number,
title and status of your open issues. Keep credentials out of the project file: agents read its content.

## Agent UI

**Settings → Better T3 → Chat → Agent UI** lets agents answer with small interactive UI such as
forms, tables, and dashboards on web and desktop. It is on by default; see [Agent UI](./agent-ui.md).

## Diagrams and data visualization

Enable **Settings → Better T3 → Chat → Diagrams & data visualization** for the
selected environment. It is off by default; older environments show it as unavailable.
The setting applies to connected web, desktop, and mobile clients and encourages the agent
to use diagrams when they help explain a concept or interpret data.

Ask, for example, “Explain this request flow with a diagram, then help me check my understanding”
or provide a table and ask “Compare these months, show the units, and explain what the data cannot tell us.”
Continue with normal chat questions to ask for a simpler explanation or explore the data.

Mermaid, PlantUML, Graphviz (`dot` or `graphviz`), Vega-Lite, and Vega code blocks appear as
readable previews that you can scroll through or open full screen. Use the diagram actions menu
to export SVG or PNG. Data charts also provide source tables and CSV export. Source tables show
input values, which may differ from aggregated values in a chart. Interactive chart selections
are available full screen.

Keep data inline: external includes, symbol libraries, and map services are not loaded. Each
diagram accepts up to 64 KiB of source and 5,000 data rows. Larger or invalid diagrams retain
their source with an explanation. Charts without source information are marked accordingly;
examples and forecasts should be identified before using a chart to make a decision.

Turning the feature off restores ordinary code blocks without deleting their content. Agent
guidance changes on the next turn. Turning it back on also renders diagrams in older messages.

## Decision models

Environments that support decision models show a dedicated model selector for Auto Reasoning. This
selector includes both ordinary text models and provider-native decision models. Native decision
models do not appear in normal agent or text-generation model lists.

Auto Reasoning considers the combined work in a turn, including investigation and verification.
If automatic selection fails, it uses at least medium reasoning when the model supports it.
Choose a reasoning level manually when you want a fixed effort.

## Thinking traces

On web and desktop, open **Settings → Better T3 → Chat → Thinking trace display**. On mobile, find the
setting in **Settings → Chat → Messages & feedback**.
Choose **No thinking traces**, **In chat** to keep traces collapsed in the conversation until you open them,
**In message** to keep traces inside the corresponding answer, or **In Working dialog** to
read them in a separate window. On mobile, tap a thinking activity to open that window.
The choice applies to this device and does not change the model's reasoning effort.

## Working status in the top bar

While an agent runs on web or desktop, its timer and total input and output tokens appear in the
middle of the chat's top bar. Hover the token totals for the full breakdown. To keep the status
above the composer, turn off **Settings → Better T3 → Chat → Working status in top bar**.

On mobile, the same setting shows the elapsed time in the chat header. The token totals stay above
the composer; tap them for the full breakdown.

## Edit chat messages

In web and desktop chats, use **Edit message** beside a completed user or assistant message.
Edit the text directly in the conversation and choose **Save correction**. This replaces the
message in place, preserving its role, attachments, and later messages. Saving does not start the
agent or add a correction message. Your next message uses the corrected conversation. Wait for
the agent to finish before editing. The separate fork action remains available to branch a chat.

This is enabled by default. Turn it off under **Settings → Better T3 → Chat → Edit chat messages**.

## Reply to chat messages

On web, desktop, and mobile, choose **Reply** on your own message or an assistant message,
or swipe your message left or an assistant message right. You can start anywhere in the message,
including its text. With a mouse or pen, use a quick, straight drag to reply; slower movement,
holding before dragging, or moving across lines keeps text selection. On touchscreens, hold to
select text. The composer shows a quote from the selected message. Changing or removing the
reply target keeps your draft.

Choose where this device displays reply topics under **Settings → Better T3 → Chat → Show replies**.

- **In chat** (default) shows replies in the conversation as they arrive. Answers quote the
  question they belong to, so several topics stay apart. Select a quote to jump to the question.
- **In side chat** opens the topic after you send. On web and desktop it opens in the right
  panel. On mobile it opens as a separate chat screen.

When a reply finishes while you are elsewhere, you get a notification with the question and the
chat it belongs to, if notifications are on for this device. Select it to open the chat. T3 Connect
does not deliver these in the background.

To reopen a topic, use **Open side chat** below the quoted message on web or desktop, or tap
the linked topic on mobile. Reply to a message in the topic to continue it. You can send or
follow a reply while the main agent works. Reply topics use the same provider, model, and
workspace as the main conversation. Stop or retry a reply from its topic. Checkpoint restore
is unavailable while the main agent or any reply topic is active.

Replies are enabled by default on supported environments. Turn them off for this device under
**Settings → Better T3 → Chat → Reply to chat messages**. Changing the display or turning off
the reply action keeps your reply history. Older environments may show replies in the side
chat until they support the in-chat display. Your device keeps its saved choice.

## 1Password

For secret references in provider settings or one-off agent requests, see
[Secrets](./secrets.md). The Better T3 Vault is separate from those references.

Open **Settings → Better T3 → Integrations → 1Password** to search your 1Password items and let
agents use them without the values appearing in chat. The same settings are available on mobile.

The computer running the T3 Code server needs the 1Password CLI (`op`) and the 1Password desktop
app with **Integrate with 1Password CLI** turned on. Changing these settings needs permission to
manage providers on that environment.

1. Turn on **Use 1Password**. To use an account other than the CLI's default, enter its
   shorthand, sign-in address, or ID and choose **Save**.
2. Choose **Load**. 1Password asks for approval on the server's computer.

Loading reads only the list of items: titles, usernames, websites, and vaults, without any
values. An item's values are read from 1Password the first time you open it or an agent uses it,
and then stay encrypted in memory, so using it again does not ask 1Password again. Nothing is
written to disk, and everything is gone after the server restarts. Starting T3 Code does not
contact 1Password. `op` runs only when you choose **Load** or **Reload**, when an agent first
searches or uses 1Password and the list is not loaded yet, when an item is read for the first
time, and after you approve an agent's change or refresh. Choose **Reload** to pick up edits made in 1Password;
it also discards the values read so far. Turning off **Use 1Password** discards the items
immediately.

Search by title, username, or website. On web and desktop the items appear as in the 1Password
app: vaults on the left, the items in the middle with a category filter and sorting by title or
last change, and the selected item's fields on the right. Every field can be copied. Passwords
and other hidden fields appear only when you show them and hide again after 30 seconds, one-time
codes when they expire. Item icons load directly from each item's website. On mobile, search the
items, filter by vault, and show or copy an item's username, password, and one-time code. An item
not read yet shows a lock button that reads it first.

The same browser opens beside a chat: add the **1Password** tab in the right panel, or choose
**Open 1Password** in the command palette.

Turn on **Let agents use 1Password** to let agents search items, read a value from a private file,
fill a password into the preview browser on the item's own website, and get one-time codes.
An agent can request up to ten items together. T3 reads the requested items that are missing
from memory in one 1Password command. Loading the item list can prompt separately.

If a webhook URL is in a Secure Note, the agent can use the note text through a private file.
You can leave the URL in the note. The file contains the entire note, including line breaks.
Search results and the list of prepared fields omit the text. If 1Password returns no value for
a Secure Note, T3 warns the agent before it requests a file. After saving the text in 1Password,
choose **Reload** in T3 to read the updated item.

When an agent wants to change an item or refresh the items, the
thread shows a card, and nothing happens until you approve it. 1Password may then ask for
approval on the server's computer as well.

Scripts an agent runs can reuse items already read in T3 instead of asking 1Password again. In
threads with **Let agents use 1Password**, commands an agent runs get `T3_VAULT_URL` and
`T3_VAULT_TOKEN`. A script posts `{"refs":["op://…"]}` to `$T3_VAULT_URL` with the header
`Authorization: Bearer $T3_VAULT_TOKEN` and gets back `{"values":{…}}`, keyed by reference, with
only the items already read in T3, for example after the agent prepared them. For any reference
missing from the answer, the script should fall back to `op read`. This works with Claude, Codex,
ACP agents, and Pi, but not with OpenCode or Cursor, whose scripts keep using `op`.

## Composer controls

On web and desktop, open **Settings → Better T3 → Composer** to arrange the input area. Enable
**Expanded composer controls** to show separate model and mode controls where space allows;
narrow layouts use the compact menu. The same section contains the workspace card deck,
context-window selector, plan bubble, and prompt improvement.

Use [appearance and language](./appearance.md#language-and-chat-layout) for visual preferences,
[resource protection](./resource-protection.md) when work waits for memory, and
[delegated work](./general-subagents.md) to follow subagent tasks. Set up
[dictation](./voice-input.md#better-t3-assemblyai-dictation) under **Better T3 → Voice**, including the
AssemblyAI key, translation model, and project speech context for the selected environment.
