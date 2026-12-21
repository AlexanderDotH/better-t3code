# Project knowledge

Project knowledge helps you and your agent find code, choose a folder for a new file and trace how
parts of the project fit together. Open **Project knowledge** in the chat to explore the same
connections your agent can see.

T3 Code builds the graph on the project server when you ask for it. It uses the current checkout
and any project notes. It works without notes and needs no model.

## Turn it on

Project knowledge is on by default. To turn it off or on again, go to
**Settings → Better T3 → Knowledge** and use **Project knowledge**. The switch applies to every
client connected to that environment. Older servers do not offer project knowledge; update T3 Code
on that environment first.

## Ask an agent

You do not need to mention project knowledge. At the start of each conversation, T3 Code tells the
agent that it can search, asks it to keep notes while it works, and lists the notes saved so far.
When an agent has to find where something is handled, or is about to create a file, it can ask
project knowledge first:

- **Find** takes a few words, such as "session expiry", and returns the most likely files with the
  reason each one matched and a line or two from it, the folders where most matches are, and any
  matching notes.
- **Place** takes a description of what is being added, such as "a settings screen in the mobile
  app", and suggests up to three folders. For each it shows similar files that are already there,
  how files there are named, and the instruction files such as `AGENTS.md` that apply.
- **Map** gives an overview of a folder: its subfolders, how many files each holds, and the package
  each one belongs to.
- **Graph** shows which files two concepts share and which local files import one another.
  Try asking “Where do login and session renewal meet? Show me the evidence for each connection.”

The answers are leads. An agent still reads the files before it relies on them.

## Use the panel

Open **Project knowledge** from the right panel of a chat, from the chat header or from the command
palette.

Type a few words to search. Results show each file with why it matched and the matching lines.
Select a file to open it at that line, or add it to the chat. Select a folder chip to limit the
search to that folder.

The panel offers these views.

- **Folders** shows the project's folders with their file counts. Expand a folder to see what is
  inside.
- **Notes** lists what you and your agents have written down about where things live.

- **Graph** shows a selection from the project. Enter a search in this view to narrow the selection.
  If the graph is missing, update the server for this environment.

## Trace a connection

1. Open **Graph** and select a keyword. The highlighted lines lead to matching files.
2. Select a second keyword under **Shared files with** to see a path between the two.
   To compare any two nodes, choose **Find a connection** and select the second node.
3. Select a line number to read the source or use **Explore file** to follow imports.
4. Choose **Add to chat** to put the selected connections in your draft.

Use **Expand** for a larger view and **Refresh** to pick up changes to the checkout or notes.
On a phone, select **Graph** to explore the same links in a list. Tap a file or keyword to see its neighbors.

## Connect keywords

Choose **Connect** in the graph or **Add note** under **Notes** on web or desktop.
Write a note such as “#login and #renewal both check the session lifetime.” Add
`src/session.ts` under **Paths** if that file handles both. The graph keeps the two keywords
separate and draws a line from each to the file.

Leave **Paths** empty to connect the two keywords directly. Dashed lines come from notes.
To change a link, edit its note. Deleting the note removes the links it supplied. A connection
can remain if the code or another note supports it.

You can delete notes on a phone. To add or edit them, use web or desktop.

## Notes

A note records something about the project's layout that was hard to find, for example "Billing
webhooks are handled in `apps/server/src/billing/`, not in the payments package." Each note has a
short name, its text and up to eight files or folders it points to. Notes make matching files rank
higher in later searches, and they appear next to the folders they point to.

Agents save a note when they find out where something lives and it was not obvious. You can add
one from the **Notes** tab, or from a file or folder with **Add note**. If a file a note points to
is moved or deleted, the note marks that path as missing so you can update it.

Notes are part of [project memory](project-memory.md). They are stored under **Where things live**
in the project's memory file, usually `.t3/MEMORY.md`, which T3 Code keeps out of Git where it can.
Every worktree of the project shares them. When project memory is set to **Off** or **Provider memory**, you can read
existing notes but not add new ones.

## Limits

- Project knowledge covers the checkout of the chat you are in. A worktree gets answers about its
  own files.
- Files your repository ignores are left out. In very large checkouts, results can be incomplete;
  the answer says so.
- A project whose folder is your home folder or the root of a drive cannot use project knowledge,
  because searching it would read almost every file below it. Add a project for a folder inside it
  instead.
- The graph shows up to 12 files and 18 keywords at a time. Two nodes may connect outside the
  current selection. Try a narrower search or explore a file to see more.
- File names, declarations, text matches and relative imports provide clues about how the code
  fits together. Check the source to confirm what actually runs.
