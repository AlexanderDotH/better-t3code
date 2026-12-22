# MCP servers

Open **Settings** and choose **Integrations** under **Better T3**. Select the environment you want
to change. Under **MCP and skills**, choose **MCP servers** or **Skills**.

Each enabled provider account has its own row. Search by server or account name.
Drag a card to a row or click its icon to choose a destination. On mobile, tap the card.

- Drag a server to **All providers** to include it in new sessions for current and future accounts.
- Drag it from **All providers** to an account to give that account its own copy. T3 uses the copy there and keeps the original for other accounts.
- Drag between accounts to move a card. Open the card to select several accounts.
- Right-click a card or open its menu and choose **Duplicate** to create a separate entry with an unused name.
- Drag a card to **Disabled** to keep its settings, then drag it back to use it again. Disabling an account copy restores the global server for that account.

Codex and Claude also block a server with the same name in their own configuration while it is disabled in T3.
An open Codex chat picks up changes on the next turn. Other providers may still load servers from their own files.

A card with a file path comes from the provider. Moving it imports the server into T3, including
environment variables and headers. T3 stores literal credentials in the environment’s secret store.
The original file stays in place. Expand **Covered by T3** to see the original. The provider can still load
that file independently, even if you later remove the server from T3. Sign in again if the server uses OAuth.

Moving a legacy card replaces the old entry after T3 saves the new one. Servers that use Server-Sent Events (SSE) or
require a working directory stay in the old format.

Configured MCP servers are supported by Codex, Claude, Cursor, OpenCode, ChatGPT, OpenAI,
OpenRouter, OpenAI Compatible, LM Studio, and Fireworks. Gemini, Grok, and Antigravity currently do
not expose this integration. Choose a supported provider account when you need these tools.

## Find and install servers

Open **Browse** in the chat card or MCP settings to search the
[official MCP Registry](https://registry.modelcontextprotocol.io) and the
[GitHub MCP Registry](https://github.com/mcp). Discovery requires no registry account or API key.
Choose **Set up**, review the
source, select a connection and provider, and fill in the requested configuration. Catalog setup
lists active providers. Choosing all providers also covers future accounts.
Remote servers may need an account. Local packages require Node.js or uv on the environment host.

Servers with other installation methods link to their source instructions for manual setup through
**Add server**. The store runs against the selected environment, including remote environments. Update an
older environment's server if its store is unavailable.

## Inspect a running session

Open a server card to inspect a
specific provider session, view tools and connection issues, or use the provider's supported refresh,
reconnect, and authorization actions. Selecting another provider here does not change Chat's
provider. An ended session is not silently replaced with another session.

**Connected** means the selected runtime confirmed a usable connection. **Pending for next session**
means configuration was saved but the runtime has not confirmed it. **Status unavailable** means the
provider does not expose server health. Unknown tool inventory is not treated as zero tools.
T3 applies changes live when the provider supports it. Codex reloads the affected chat when its tool settings change.
The internal T3 server is locked and excluded from user-server totals.

Managing servers requires provider management access. Runtime actions require operate access. Remote
clients must complete host-only authorization on the environment's host. Credentials remain there.
Update older environments before using the board.

To inspect Model Context Protocol (MCP) connections on mobile, open **MCP servers** in the chat menu.
The tool total includes tools reported by connected user servers. After the session ends, you can still see the last reported inventory.
