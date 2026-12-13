# Thread search

Runs the AI thread search's two model steps with the server's Codex text generator: turning a description into keyword queries, and ranking candidate threads against it. It grades itself.

## Run

```sh
cd evals
pnpm thread-search --model <codex model> --out runs/thread-search
```

- It uses your local Codex login, like the server does. Each case makes two small model calls.
- `--case <id>` limits the run to one case. Repeat the flag for multiple cases.
- A run writes `results.json`: each case's queries and ranking, and whether each step passed.

## Add a case

Add an entry to `cases.ts` with an `id`, a `source`, the `description`, `today`, the `expectedTerms` one query must contain, the `candidates`, and `expectedFirst` (null when no candidate fits).
