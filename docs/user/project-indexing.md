# Project indexing

Open **Settings → Better T3 → Project Indexing** to select a project and checkout. Each worktree has its own graph. Connected clients read it from the server that owns the project.

## Choose a mode

- **Lightweight graph** shows project structure, imports, dependencies and basic symbols. It runs locally on the project server and can stay enabled while full indexing is off.
- **Full indexing** adds compiler analysis, features, tests and cross-file relationships. Enable project indexing for the environment and checkout, then choose **Index project**. It uses local tools and never installs dependencies or runs project tests.
- **Enhanced indexing** adds model-generated explanations and semantic search. It requires full indexing and a separate opt-in for the project. You can use the other modes without a model.

To stop all graph processing, disable both full indexing and the lightweight graph. Older servers show the controls and views they support.

## Explore a change

Open **Knowledge Graph** in the project or chat. Search for a component or symbol and select **Show impact** to see related code. Use **Trace execution** to follow a path and **Show tests** to find relevant tests. Open the source at the cited line before relying on a finding.

**Current changes** compares the checkout with a Git reference. **Git history** uses recent local commits. Files that change together may be related even if they never call each other. **Tests** distinguishes likely test relationships from observations in available coverage reports. Missing coverage data leaves the result unknown.

Choose **Add to context** to include a reference in the composer, or **Ask agent** to prepare a question about the selection. When automatic context is enabled, new turns can receive up to 2,000 tokens of relevant project evidence by default. Agents can request more through `project_context` and `knowledge_graph_query`. If you enable references during compaction, T3 looks up the current source for those references when the conversation resumes.

## Control model usage

Before enabling enhanced indexing, check the **Source preview** and set a monthly token limit. The preview shows an example of the redacted content. Review excluded paths and file types before choosing providers. After opt-in, analysis runs automatically as the project changes. Selected source excerpts and summaries can go to the configured providers. Optional reranking can also send task text.

Automatic summarisation prefers an available Luna model and falls back to the configured text generation model. You can choose a specific model. Vectors are stored locally. The default vector calculation is local, with optional embedding models from LM Studio or an OpenAI-compatible provider.

Monthly limits are shared across the project's worktrees on that server and reset at the start of each UTC month. Subscription models count towards the token limit. Metered providers also require a USD limit and known rates. The server reserves budget before a request and keeps the reservation if the provider omits usage. Check **Usage history** to see spending or why processing paused. Disabling enhanced indexing stops further background model requests. AI diff review remains a separate action.

## Keep it current

With automatic updates enabled, the server compares source hashes and reindexes changed files and their affected dependents, including changes found after reconnecting or switching branches. Unchanged files keep their indexed results. Changes to project configuration or rules can require a broader refresh. **Pause** stops updates while preserving the published index; **Resume** reconciles changes. **Rebuild** reconstructs derived data, and **Cancel** stops the current job without deleting the last published revision. **Clear** removes generated index data and disables indexing for that checkout. None of these actions changes project source files.

If you used an earlier preview of Project Indexing, enable it again for each project. T3 rebuilds the local index from source; previous index contents and project indexing settings are not imported.

Turning off the environment's Project Indexing switch pauses work across its projects while retaining their settings and published data. Home directories and filesystem roots cannot be indexed; select a narrower project folder.

## Interpret results

Named declarations are indexed in JavaScript, TypeScript/TSX, C#, Java, Python, Go, Rust, Kotlin, C, C++, Objective-C, Ruby, PHP, Scala, Bash, Dart, Elixir, OCaml, ReScript, Solidity, Zig, and Emacs Lisp. Other text sources remain searchable as files; Swift and Lua currently have file-level coverage. After upgrading language support, choose **Rebuild** once to extract declarations from existing files.

JavaScript, TypeScript, C#, and Java can also use compiler information to confirm call targets when the required project configuration, dependencies, and runtimes are available. Other languages provide syntax facts and supported import references, with explicit local file links where these can be established. Calls without compiler confirmation remain unresolved. A static relationship does not prove a runtime execution path. Dynamic references, missing dependencies, unsupported syntax, and excluded files appear as gaps.

Extracting all files is followed by **Resolving relationships**. Search becomes available when the finished revision is published; a partial index remains usable with its reported gaps.

Original `AGENTS.md` instructions and applicable configuration files are returned with their paths. Nearby code can illustrate an observed pattern, but it is not a repository rule. If the context says a rule was too large to include, open the named file before acting.

C# compiler analysis needs the .NET 10 runtime on the server; Java compiler analysis needs Java 21 or later. Syntax indexing remains available without either runtime. The index is generated under the project's private `.t3` directory and should not be committed or included in support exports. Source-hash checks exclude stale evidence from ordinary queries until it is refreshed.
