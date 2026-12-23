import { useAtomValue } from "@effect/atom-react";
import {
  AuthOrchestrationReadScope,
  type EnvironmentId,
  resolveBetterT3FeatureFlag,
} from "@t3tools/contracts";

import { useExtensionAccess } from "../state/extensions.ts";
import { serverEnvironment, useEnvironmentScope } from "../state/server.ts";

/** Whether this thread offers project knowledge and extensions. `plain` rules out links, previews and subagents. */
export function useBetterT3ThreadFeatures(environmentId: EnvironmentId, plain: boolean) {
  const extensions = useExtensionAccess(environmentId);
  const canReadKnowledge = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const supportsKnowledge = useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
    (config) =>
      config !== null &&
      config.environment.capabilities.projectKnowledgeVersion !== undefined &&
      resolveBetterT3FeatureFlag(config.settings.betterT3Environment, "knowledge.graph"),
  );
  return {
    showKnowledge: supportsKnowledge && canReadKnowledge && plain,
    showExtensions: extensions.supported && extensions.allowed && plain,
  };
}
