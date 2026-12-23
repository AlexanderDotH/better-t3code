import * as Schema from "effect/Schema";

import {
  buildThreadTitlePrompt,
  type BranchNamePromptInput,
} from "../server/textGenerationPrompts.ts";
import { metadataPrompt } from "./textGenerationPrompts.ts";

export type ThreadMetadataPromptInput = BranchNamePromptInput;
export function buildThreadMetadataPrompt(input: ThreadMetadataPromptInput) {
  const title = buildThreadTitlePrompt({ ...input, imageInputs: false });
  return {
    prompt: metadataPrompt(
      `${title.prompt.replace("Return JSON with keys title and needsRefinement.", 'Return JSON with exactly two keys: "title" and "branch".').replace(/Set needsRefinement[^\n]*\n/, "")}\nbranch must be a concise semantic git branch fragment for the requested work.`,
    ),
    outputSchema: Schema.Struct({ title: Schema.String, branch: Schema.String }),
  };
}
