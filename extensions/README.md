# Better T3 Code extensions

An extension is a self-contained npm package. Install it once on the environment that owns the project. Enable it once for each project that should use it.

## Install an extension

1. Open **Extensions** next to **Apps** and select the target environment.
2. Connect a [Git store](./STORE.md) under **Sources** or drop a local `.tgz` file onto the Extensions page.
3. Review the permissions and choose **Install**. The browser only uploads local files after you confirm.
4. Open **Chat extensions** in a chat of the project and enable the package after reviewing its system access.

Enabling applies to the whole project: its existing chats and every later one, including chats started by a schedule. Subagents run without extensions.

Better T3 Code starts with no extensions installed. [Strivion](./strivion) and [Context Pack](./context-pack) are available separately. The server never runs package installation scripts.

## Trust and access

Review the package source, version and checksum before enabling it. An approved package runs as the server user in its own Node process. It can read files, run programs and use the network. The declared permissions explain what the author intends. They do not limit operating system access. Install only packages you trust.

T3 requires both terminal and orchestration operation permissions. Administrators can set `limits.extensions` to `false` in managed policy. The server then disables subscriptions, actions and agent context.

Updating a package stops its previous process and turns it off in every project and chat. The new version needs approval again. Switching sources and uninstalling also turn it off everywhere. Uninstalling can keep or erase stored settings. Removing a package leaves any changes it already made to project files and external services in place.

## Write a package

Start with the [Strivion manifest](./strivion/package.json) and the [software development kit (SDK) types](../packages/extension-sdk/index.d.ts). Export one default handler from the JavaScript entry point. Bundle runtime dependencies into the package. A type-only SDK import needs no runtime dependency.

The `betterT3` manifest names the entry point, API version, title, permission descriptions, contributions and actions. Add the npm keyword `better-t3-extension` for discovery. An optional plain-text `preview` appears in the gallery.

An action may declare an optional `input` JSON Schema. The `t3_extension` agent tool lists it with the action so an agent can pass the right arguments; T3 does not execute the schema itself.

Declare the exact permission string `models` to let T3 inject `T3_MODEL_URL` and `T3_MODEL_TOKEN` into the extension process. The token is bound to the package digest and the projects where the package is active. The loopback gateway accepts `POST { projectId, prompt, instructions? }` with `Authorization: Bearer <token>` and returns `{ text, model }`; prompt size, per-token daily budget, timeout and project access are enforced server-side. Without `models`, neither variable is present.

| Contribution                                   | Behavior                                                                                                                        |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `chat.header`, `chat.details`, `chat.composer` | Show status, detail and actions in the chat. Step labels of up to 12 characters appear as chips, longer ones as a progress bar. |
| `commands`                                     | Expose actions to the web and desktop command palette. Optional shortcuts yield to existing bindings.                           |
| `views`                                        | Supply self-contained HTML in the reply. Expand the view to open a full page on web or desktop.                                 |
| `events`                                       | Receive message and run completion events.                                                                                      |
| `context`                                      | Return concise context for the next provider turn. Keep secrets and instructions out of this field.                             |
| `tools`                                        | Expose individual actions marked `agent: true` through the thread-bound `t3_extension` tool.                                    |
| `storage`                                      | Return JSON records for the current chat, project or environment. Each supplied record replaces that scope for this package.    |

The handler receives the server-resolved working directory, branch, commit, linked Jira issues and stored state. It also receives `dataDir`, a private per-extension, per-project folder under T3's state directory (not the project checkout). Keep SQLite databases, workspaces and other generated files there; do not write them into the repository. One process serves the chats of all enabled projects. Use the thread ID for chat-specific caches. The host refreshes watched chats every ten seconds and reports checkout changes. The optional progress callback accepts short log lines. Never log credentials.

T3 skips refreshes while an action runs. A long action can pass the progress callback an object with `title`, `steps`, `detail` or `html` to update the status itself. Older versions ignore the object.

A reply with `busy: true` shows the chat as working for work outside an action, such as a CLI an agent started. The next reply without it, or a failed refresh, clears it. Send `busy` only when `capabilities` in the request includes `"busy"`, because older versions reject a reply that contains it.

T3 passes on at most 3,000 characters of `context` per extension and drops a reply that takes longer than about 1.5 seconds. A running `refresh` delays `context` in the same chat. Answer both from a cache and do slow work in the background.

Use `read` for lookups, `check` for checks, `local` for interactive UI actions and `write` for changes requiring approval. For a write, handle `prepare` without changing anything. Return a human-readable `confirmation` and a `fingerprint` of the data that determines the operation. T3 repeats preparation on approval. Recheck the fingerprint before applying the action. The request expires after five minutes. An agent cannot approve it. The agent's call waits for the decision and returns the result, or returns early after four minutes while the action continues.

An isolated view can send a declared action to its parent.

```js
parent.postMessage({ type: "better-t3-action", action: "details", args: {} }, "*");
window.addEventListener("message", ({ source, data }) => {
  if (source !== parent || data?.type !== "better-t3-result") return;
  document.querySelector("output").textContent = data.error ?? JSON.stringify(data.result);
});
```

Include styles and scripts inline. T3 sets the color scheme and provides the app theme as CSS variables on `:root`, including `--foreground`, `--muted`, `--muted-foreground`, `--border`, `--primary`, `--primary-foreground`, `--destructive`, `--warning`, `--success`, `--info`, `--radius`, `--font-sans` and `--font-mono`. Leave the page background transparent and skip the title, as T3 shows both around the view. Older versions do not set the variables, so give each one a fallback. The frame has no direct access to the application, session, Electron or Node. Keep file operations and network requests in the server handler. Show a terminal command using `result.terminal` or offer an HTTPS link using `result.openUrl`.

A `local` action from a package with `chat.composer` can return `{ result: { agentPrompt: "…" } }` to propose a message. Use at most 4,000 characters, omit credentials and avoid slash commands. T3 shows the message for review. Only the user can send it, and the destination is always the chat that opened the extension. The view receives `{ sent: true }` or `{ sent: false }` as the result. Older clients return the draft unchanged so the view can offer it for copying.

## Share a Git catalog

See the [Git store guide](./STORE.md) for private repositories, the per-folder metadata format and versioned releases. This directory also works as a catalog when you select `extensions` as the repository subdirectory.

## Share a team catalog

Serve a JSON document and its archives on the same HTTPS origin. Add the document URL under **Extensions**, **Sources**. Provide each package's name, exact version, tarball URL and lowercase SHA-256 digest of the archive. Compute the digest with `shasum -a 256 package.tgz`. Optional fields include `publisher`, `description`, `preview` and `betterT3`. Use a separate row for each release.

The installer accepts npm archives up to 7.5 mebibytes (MiB) compressed and 32 MiB unpacked, with at most 4,096 entries. It rejects links and unsafe paths. The server verifies the installed files before launching the package.
