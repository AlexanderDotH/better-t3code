# Project knowledge: no index of our own

Project knowledge (`find`, `place`, `map`, `graph` and notes) replaced the Better T3 Knowledge Graph and
Project Indexing. Those kept their own extracted stores with jobs, revisions, watchers, compiler
helpers and optional model calls. Agents mostly needed two answers, "where is X handled" and "where
does X belong", and the stores cost more to keep correct than those answers were worth. Do not
reintroduce a persistent index, a background extraction job or a model call without a measured case
that the live search cannot answer.

## Constraints

- **Search is live.** Every answer is computed on request from the server's
  [workspace search index](../../apps/server/src/workspace/WorkspaceSearchIndex.ts), the same one
  that serves file search and mentions. It already watches the checkout and applies ignore rules, so
  there is no enable step, no stale revision and nothing to migrate. Ranking and placement are pure
  functions over its results, in [`apps/server/src/projectKnowledge/`](../../apps/server/src/projectKnowledge/).
  Content searches stay bounded and report `truncated` instead of growing the answer.
- **Graphs are query results.** Files use worktree-relative paths as identities. Keywords use
  their own names so two topics can point to the same file. Clients can trace associations in
  either direction, but an import always records the line in the importing file. Keep the
  graph bounded and resolve every file through the workspace index before reading it.
- **Notes are project memory.** A note is a project memory entry in the `code-map` section with
  workspace-relative `paths`. It follows project memory's storage, sharing across worktrees, write
  policy and modes; there is no second store. A path that no longer exists is reported as missing,
  not dropped.
- **Results are leads, not authority.** A match says where a name or text occurs, not what runs.
  Tool text tells agents to read the files before relying on them, and instruction files are
  returned by path so the agent reads the original.
- **Scope comes from the authenticated caller.** The MCP tool derives the checkout from the
  invoking thread, and client RPCs resolve the project or thread on the server: the thread's
  worktree when it has one, else the project root. A request never names a filesystem root, and
  input paths must be relative and stay inside that root.

The old features' database migrations stay in the migration history, and their on-disk data is left
in place rather than deleted.
