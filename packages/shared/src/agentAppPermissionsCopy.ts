import type { AgentAppPermission } from "@t3tools/contracts";
import { mFallback, msg, type M } from "gt-i18n";

const PERMISSION_COPY = {
  archive: {
    title: msg("Keep an archive of chat exports"),
    detail: msg(
      "Reads the chat exports you attach and stores their messages and files on this environment. This alone sends nothing.",
    ),
  },
  media: {
    title: msg("Show pictures and files to the AI model"),
    detail: msg(
      "Sends pictures, frames of videos and the content of documents to the AI model this app uses.",
    ),
  },
  transcription: {
    title: msg("Transcribe recordings"),
    detail: msg(
      "Sends voice messages and the sound of videos to AssemblyAI in the EU, with your AssemblyAI key.",
    ),
  },
  background: {
    title: msg("Analyze in the background"),
    detail: msg(
      "After you confirm an import, ask a question or have reports written again, sends messages to the AI model this app uses, without the usual limit on agents.",
    ),
  },
} satisfies Record<AgentAppPermission, { title: unknown; detail: unknown }>;

/** What a permission of a saved app means, in plain words: what it reads, what it sends and to whom. */
export function agentAppPermissionText(permission: AgentAppPermission, resolve: M = mFallback) {
  const { title, detail } = PERMISSION_COPY[permission];
  return { title: resolve(title), detail: resolve(detail) };
}
