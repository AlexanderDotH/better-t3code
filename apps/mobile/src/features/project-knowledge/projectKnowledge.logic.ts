import {
  ProjectKnowledgeFailureReason,
  resolveBetterT3FeatureFlag,
  type ServerConfig,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { msg } from "gt-react-native";

import { m, type MessageResolver } from "../../betterT3/messages";
import { fileRoutePathSegments } from "../files/filePath";

export type ProjectKnowledgeAccess = "unsupported" | "disabled" | "available";

export function resolveProjectKnowledgeAccess(config: ServerConfig): ProjectKnowledgeAccess {
  if (config.environment.capabilities.projectKnowledgeVersion === undefined) return "unsupported";
  return resolveBetterT3FeatureFlag(config.settings.betterT3Environment, "knowledge.graph")
    ? "available"
    : "disabled";
}

export type ProjectKnowledgeRouteParams = {
  readonly environmentId: string;
  readonly projectId: string;
  readonly threadId?: string;
  /** The folder the screen lists; the workspace root when omitted. */
  readonly path?: string;
};

/** The thread menu offers project knowledge only where it can answer. */
export function projectKnowledgeThreadEntry(input: {
  readonly config: ServerConfig;
  readonly environmentId: string;
  readonly projectId: string;
  readonly threadId: string;
}): ProjectKnowledgeRouteParams | null {
  if (resolveProjectKnowledgeAccess(input.config) !== "available") return null;
  return {
    environmentId: input.environmentId,
    projectId: input.projectId,
    threadId: input.threadId,
  };
}

const isFailureReason = Schema.is(ProjectKnowledgeFailureReason);

export function projectKnowledgeFailureReason(
  failure: unknown,
): ProjectKnowledgeFailureReason | null {
  if (typeof failure !== "object" || failure === null) return null;
  if (!("_tag" in failure) || failure._tag !== "ProjectKnowledgeError") return null;
  return "reason" in failure && isFailureReason(failure.reason) ? failure.reason : null;
}

/** Copy for a failed request; server detail stays English, so known reasons get our own words. */
export function projectKnowledgeErrorText(
  failure: unknown,
  fallback: string,
  resolve: MessageResolver = m,
): string {
  switch (projectKnowledgeFailureReason(failure)) {
    case "disabled":
      return resolve(msg("Project knowledge is switched off on this environment."));
    case "workspace_unavailable":
      return resolve(msg("This project's folder is not available on the environment right now."));
    case "invalid_path":
      return resolve(msg("This folder is outside the project."));
    case "write_forbidden":
      return resolve(msg("You are not allowed to change notes on this environment."));
    case "search_failed":
      return resolve(msg("The search did not finish. Try again."));
    case "workspace_too_broad":
      return resolve(
        msg(
          "Project knowledge cannot search a home folder or the root of a drive. Add a project for a folder inside it.",
        ),
      );
    case null:
      return fallback;
  }
}

/** A file opens in the thread's file viewer, which resolves paths against the same checkout. */
export function projectKnowledgeFileTarget(input: {
  readonly environmentId: string;
  readonly threadId: string | undefined;
  readonly path: string;
  readonly line?: number;
}) {
  if (input.threadId === undefined) return null;
  const path = fileRoutePathSegments(input.path);
  if (path.length === 0) return null;
  return {
    environmentId: input.environmentId,
    threadId: input.threadId,
    path,
    ...(input.line === undefined ? {} : { line: String(input.line) }),
  };
}

export function projectKnowledgeName(path: string): string {
  const trimmed = path.replace(/\/+$/, "");
  return trimmed.slice(trimmed.lastIndexOf("/") + 1) || trimmed;
}
