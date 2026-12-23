import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { ChildProcessSpawner } from "effect/process";
import { assert, it } from "@effect/vitest";
import { SpawnExecutableResolution } from "@t3tools/shared/shell";
import { probeSourceControlProvider } from "@t3tools/source-control-core/server/discovery";
import { processOutput } from "@t3tools/source-control-testing/TestSourceControlHost";

import * as GitLabSourceControlProvider from "../server/GitLabSourceControlProvider.ts";

const onPath = (command: string) => `/usr/bin/${command}`;

it.effect("lists every glab host while naming the current host's login", () =>
  Effect.gen(function* () {
    const currentHost = `lds-gitlab.example.test
  ✓ Logged in to lds-gitlab.example.test as work-user (keyring)
`;
    const allHosts = `gitlab.com
  ✓ Logged in to gitlab.com as personal-user (keyring)
${currentHost}broken.example.test
  x broken.example.test: API call failed: context deadline exceeded
  ✓ Token found in configuration file (plaintext): ******

   ERROR

  x could not authenticate to one or more of the configured GitLab instances.
`;
    const item = yield* probeSourceControlProvider({
      spec: GitLabSourceControlProvider.discovery,
      cwd: "/repo",
      process: {
        run: ({ args }) =>
          Effect.succeed(
            args[0] === "--version"
              ? processOutput("glab 1.133.0\n")
              : args.includes("--all")
                ? processOutput(allHosts, { exitCode: ChildProcessSpawner.ExitCode(1) })
                : processOutput(currentHost),
          ),
      },
    });
    assert.strictEqual(item.auth.status, "authenticated");
    assert.deepStrictEqual(item.auth.account, Option.some("work-user"));
    assert.deepStrictEqual(item.auth.host, Option.some("lds-gitlab.example.test"));
    assert.deepStrictEqual(
      item.auth.accounts?.map((entry) => [entry.host, entry.account]),
      [
        ["gitlab.com", "personal-user"],
        ["lds-gitlab.example.test", "work-user"],
      ],
    );
    assert.deepStrictEqual(
      item.auth.detail,
      Option.some("glab could not verify its login for broken.example.test."),
    );
  }).pipe(Effect.provideService(SpawnExecutableResolution, onPath)),
);
