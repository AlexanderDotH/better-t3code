import { RegistryContext } from "@effect/atom-react";
import {
  type AtomCommand,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { useContext, useEffect, useState } from "react";

export interface ProjectKnowledgeQuery<A> {
  /** The last answer, kept while a newer request runs so lists never blank out. */
  readonly data: A | null;
  readonly error: unknown;
  readonly pending: boolean;
}

/**
 * Runs a read command whenever its request changes. `request` is compared by its JSON, and
 * `revision` re-runs the same request after a write.
 */
export function useProjectKnowledgeQuery<W, A, E>(
  command: AtomCommand<W, A, E>,
  request: W | null,
  revision: number,
): ProjectKnowledgeQuery<A> {
  const registry = useContext(RegistryContext);
  const key = request === null ? null : JSON.stringify([request, revision]);
  const [settled, setSettled] = useState<{
    readonly key: string;
    readonly data: A | null;
    readonly error: unknown;
  } | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetches from the environment whenever the request or revision changes
  useEffect(() => {
    if (key === null) return;
    const [input] = JSON.parse(key) as [W, number];
    const controller = new AbortController();
    void runAtomCommand(registry, command, input, {
      reportFailure: false,
      signal: controller.signal,
    }).then((result) => {
      if (controller.signal.aborted) return;
      setSettled((previous) =>
        result._tag === "Success"
          ? { key, data: result.value, error: null }
          : { key, data: previous?.data ?? null, error: squashAtomCommandFailure(result) },
      );
    });
    return () => controller.abort();
  }, [registry, command, key]);

  if (key === null) return { data: null, error: null, pending: false };
  return {
    data: settled?.data ?? null,
    error: settled?.key === key ? settled.error : null,
    pending: settled?.key !== key,
  };
}
