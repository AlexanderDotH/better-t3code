# Manage skills

In **Settings**, choose **Integrations** under **Better T3**. Select the environment and open
**Skills** under **MCP and skills**. The board shows global skills for this environment.
You can create, edit, enable, disable, or delete reusable instructions here.

On web and desktop, open **Browse** from the **Skills** tab or the **Tools & skills** chat card to
search the public [skills.sh catalog](https://skills.sh), or enter a public GitHub repository such as
`anthropics/skills` or its GitHub URL to browse its current skills. Search and installation require
no registry account or API key. Preview the instructions and source,
choose the installation scope, then install. T3 includes supporting files. Use `/skill-name` in chat.
If the source changes after previewing, reopen the preview before installing. When a publisher
lists an old-to-new skill name in its GitHub release notes, the preview resolves the new name and
shows the current version before installation. If no confirmed replacement exists, browse the
repository's current skills from the preview.

Search by skill or account name. Click a skill's icon to choose a destination.
Drag a skill from **All providers** to an account to create an independent copy with its supporting files.
Drag the copy between accounts to move it. Right-click a card and choose **Duplicate** to create a separate skill with a new name.
T3 stops the copy if a supporting file is a symbolic link.

Drag a T3 skill to **Disabled** to turn it off. Drag it back to reactivate it.
Open a card to select several providers. On mobile, tap the skill and choose a destination.
See [how T3 links the shared folder](./better-t3.md#share-mcp-servers-and-skills). Read-only skills show their source.

Keep a skill focused on one reusable workflow. Give it a clear name and description so an agent can
recognize when it applies. Enable or disable a skill without deleting its instructions.
