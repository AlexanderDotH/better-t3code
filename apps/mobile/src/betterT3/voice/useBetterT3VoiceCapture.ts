import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, ProjectId, ServerConfig, ThreadId } from "@t3tools/contracts";

import {
  assemblyAiCaptureConfigured,
  createAssemblyAiCapture,
} from "../../features/voice-input/assemblyAiCapture";
import { assemblyAiStreamingEnvironmentAtom } from "../../features/voice-input/voiceDestination";
import { serverEnvironment } from "../../state/server";

/** The AssemblyAI capture for a composer, or undefined when the device recorder should be used. */
export function useBetterT3VoiceCapture(input: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly threadId: ThreadId | undefined;
  readonly serverConfig: ServerConfig | null;
  readonly outputLanguage: "english" | "native";
}) {
  const assemblyAiEnvironmentId = useAtomValue(
    assemblyAiStreamingEnvironmentAtom(input.environmentId),
  );
  const assemblyAiConfig = useAtomValue(serverEnvironment.configValueAtom(assemblyAiEnvironmentId));
  const assemblyAiPermitted = useAtomValue(
    serverEnvironment.startSpeechStreamingSession.permissionAtom(assemblyAiEnvironmentId),
  );
  return assemblyAiEnvironmentId !== null &&
    assemblyAiPermitted &&
    assemblyAiCaptureConfigured(assemblyAiConfig ?? null)
    ? createAssemblyAiCapture({
        environmentId: assemblyAiEnvironmentId,
        chatEnvironmentId: input.environmentId,
        projectId: input.projectId,
        threadId: input.threadId,
        processingSupported:
          input.serverConfig?.environment.capabilities.supportsSpeechDictationProcessing === true,
        outputLanguage: input.outputLanguage,
      })
    : undefined;
}
