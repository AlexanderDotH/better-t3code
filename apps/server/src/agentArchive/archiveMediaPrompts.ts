import type { ArchiveMediaKind, ArchiveSettings } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

import { UNTRUSTED_DATA_RULE, untrustedData } from "./ArchiveModel.ts";
import { PictureRegion } from "./ArchiveMediaTools.ts";

const Texts = Schema.Array(Schema.String);

export const MediaAnswer = Schema.Struct({
  summary: Schema.String,
  description: Schema.String,
  observations: Texts,
  interpretations: Texts,
  unreadable: Texts,
  visibleText: Schema.String,
  conversation: Schema.String,
});
export type MediaAnswer = typeof MediaAnswer.Type;

export const MAX_CROPS = 4;
export const PictureAnswer = Schema.Struct({
  ...MediaAnswer.fields,
  crops: Schema.Array(Schema.Struct({ ...PictureRegion.fields, reason: Schema.String })),
});
export type PictureAnswer = typeof PictureAnswer.Type;

/** Several files share one call, so each answer carries the id the prompt gave its file. */
const perFile = <Fields extends Schema.Struct.Fields>(answer: Schema.Struct<Fields>) =>
  Schema.Struct({ items: Schema.Array(Schema.Struct({ id: Schema.Number, ...answer.fields })) });
export const PictureAnswers = perFile(PictureAnswer);
export const PictureDetailAnswers = perFile(MediaAnswer);

const Scenes = Schema.Array(
  Schema.Struct({
    startSeconds: Schema.Finite,
    endSeconds: Schema.Finite,
    description: Schema.String,
  }),
);
export const VideoPartAnswer = Schema.Struct({
  scenes: Scenes,
  observations: Texts,
  visibleText: Schema.String,
});
export const VideoAnswer = Schema.Struct({ ...MediaAnswer.fields, gaps: Texts });
export const ShortVideoAnswer = Schema.Struct({ ...VideoAnswer.fields, scenes: Scenes });

export const IssuesAnswer = Schema.Struct({
  items: Schema.Array(
    Schema.Struct({
      id: Schema.Number,
      assigned: Schema.Boolean,
      assignment: Schema.String,
    }),
  ),
});

/** The chat around a medium, as the prompts show it. */
export interface ChatLine {
  readonly time: string;
  readonly from: string;
  readonly text: string;
  readonly attachment?: string;
}

const rules = (settings: ArchiveSettings) => `${UNTRUSTED_DATA_RULE}

Write every field in this language: ${settings.language}. Only visibleText keeps the language of the original.

What belongs where:
- summary: one or two sentences that say what this is.
- description: the whole content in connected prose, complete enough that somebody who cannot see it can answer detailed questions about it later.
- observations: single facts that can be seen, read or heard. One fact per entry.
- interpretations: everything that goes beyond that, each with its reason and worded as a guess.
- unreadable: what is cut off, blurred, covered, too small or too dark to tell.
- visibleText: all readable text exactly as written, line by line. Empty if there is none.
- conversation: how it relates to the messages around it, and what in them supports that. Say so if no relation can be seen.

People: describe them only by what can be seen. Never say who somebody is from their face, body or voice. A name may come only from the messages. Then it goes into interpretations, with the message as the reason. Never guess origin, religion, health or sexual orientation.
Never invent anything to fill a gap.`;

const LOOK_AT =
  "Go through these points and cover each one that applies: the people with their number, apparent age group, visible features, hair, clothing, posture and facial expression; colours; objects; the room; the surroundings; light and time of day; what is happening; where things are in relation to each other; readable text; screens and what they show; small details in the background; the relation to the conversation.";

const chat = (lines: ReadonlyArray<ChatLine>) =>
  lines.length === 0
    ? "No message of the chat refers to this file."
    : `The messages around it, in order. The attachment marked "this file" is the one to describe:\n${untrustedData("messages", lines)}`;

interface MediumFacts {
  readonly kind: ArchiveMediaKind;
  readonly name: string;
  readonly sent: number;
}

const medium = (facts: MediumFacts) =>
  untrustedData("file", { name: facts.name, sentInThisChat: `${facts.sent} times` });

export interface PicturePromptFile {
  readonly medium: MediumFacts;
  /** How many of the attached pictures belong to this file. */
  readonly pictures: number;
  readonly chat: ReadonlyArray<ChatLine>;
}

const pictureFiles = <File extends PicturePromptFile>(
  files: ReadonlyArray<File>,
  describe: (file: File, firstPicture: number) => string,
) => {
  let next = 1;
  return files
    .map((file, index) => {
      const firstPicture = next;
      next += file.pictures;
      return `File ${index + 1}, a ${file.medium.kind === "sticker" ? "sticker" : "picture"}. ${describe(file, firstPicture)}
${medium(file.medium)}
${chat(file.chat)}`;
    })
    .join("\n\n");
};

const pictureRange = (first: number, count: number) =>
  count === 1 ? `attached picture ${first}` : `attached pictures ${first} to ${first + count - 1}`;

const eachOnItsOwn = (count: number) =>
  count === 1
    ? "Answer with one item, id 1."
    : `There are ${count} files, listed at the end. Answer with one item for each of them, with its id. Treat each on its own and as thoroughly as if it were the only one. Never carry a person, a detail or a guess over from one file to another.`;

export const picturePrompt = (input: {
  readonly settings: ArchiveSettings;
  readonly files: ReadonlyArray<PicturePromptFile>;
}) => `Describe pictures and stickers from a private chat for an archive its owner searches later. ${eachOnItsOwn(input.files.length)}

${LOOK_AT}

${rules(input.settings)}
- crops: up to ${MAX_CROPS} regions you want to see enlarged, because text, a screen, a face's expression or a background detail is too small to tell. x, y, width and height are fractions from 0 to 1 of the file's first picture, from its upper left corner. Leave it empty if the picture is clear.

${pictureFiles(input.files, ({ pictures }, first) =>
  pictures === 1
    ? `It is ${pictureRange(first, 1)}.`
    : `It moves: ${pictureRange(first, pictures)} are successive moments of it, in order. Describe the movement too.`,
)}`;

export const pictureDetailPrompt = (input: {
  readonly settings: ArchiveSettings;
  readonly files: ReadonlyArray<PicturePromptFile & { readonly first: PictureAnswer }>;
}) => `You described pictures and stickers from a private chat and asked for enlarged regions. ${eachOnItsOwn(input.files.length)}

Give the complete description again: keep what is right, correct what the enlarged regions disprove, and add what they show. List under unreadable only what is still unclear.

${rules(input.settings)}

${pictureFiles(input.files, ({ first: { crops, ...answer } }, first) => {
  const regions = crops.map(({ reason }, index) => ({ picture: first + 1 + index, reason }));
  return `The whole of it is ${pictureRange(first, 1)}. The attached pictures after it are these regions:
${untrustedData("regions", regions)}
Your first description:
${untrustedData("first_description", answer)}`;
})}`;

export const formatMoment = (ms: number) => {
  const seconds = Math.floor(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${String(seconds % 60).padStart(2, "0")}`;
};

const frames = (timesMs: ReadonlyArray<number>) =>
  `The pictures are frames of the video, in this order, at these seconds: ${timesMs.map((at) => (at / 1000).toFixed(1)).join(", ")}.`;

const SCENES =
  "- scenes: what happens, in time order without gaps between the given seconds. Start a new scene when the place, the people or the action changes. Describe movement only where successive frames show it.";

export const videoPartPrompt = (input: {
  readonly settings: ArchiveSettings;
  readonly timesMs: ReadonlyArray<number>;
  readonly durationMs: number;
  readonly part: number;
  readonly parts: number;
  readonly before: string | undefined;
}) => `Describe part ${input.part} of ${input.parts} of a video from a private chat that is ${(input.durationMs / 1000).toFixed(1)} seconds long. ${frames(input.timesMs)}

${LOOK_AT}

${rules(input.settings)}

Only these fields are needed for a part:
${SCENES}
- observations and visibleText, as described above.

${input.before === undefined ? "This is the beginning." : `The last scene of the part before:\n${untrustedData("scene_before", input.before)}`}`;

export interface VideoPromptInput {
  readonly settings: ArchiveSettings;
  readonly medium: MediumFacts;
  readonly durationMs: number;
  readonly chat: ReadonlyArray<ChatLine>;
  readonly transcript: ReadonlyArray<{ readonly at: string; readonly text: string }> | null;
  readonly gaps: ReadonlyArray<string>;
}

const videoMaterial = (input: VideoPromptInput) => `${medium(input.medium)}

${chat(input.chat)}

${
  input.transcript === null
    ? "There is no transcript of the sound."
    : input.transcript.length === 0
      ? "The sound track has no speech."
      : `What is said, made by software and possibly wrong in places:\n${untrustedData("transcript", input.transcript)}`
}

- gaps: what this description cannot cover, as sentences for the reader. Include each of these, in the language above: ${JSON.stringify(input.gaps)}`;

export const shortVideoPrompt = (
  input: VideoPromptInput & { readonly timesMs: ReadonlyArray<number> },
) => `Describe a video from a private chat for an archive its owner searches later. It is ${(input.durationMs / 1000).toFixed(1)} seconds long. ${frames(input.timesMs)}

${LOOK_AT}

${rules(input.settings)}
${SCENES}

${videoMaterial(input)}`;

export const wholeVideoPrompt = (
  input: VideoPromptInput & {
    readonly scenes: ReadonlyArray<{ readonly at: string; readonly description: string }>;
    readonly observations: ReadonlyArray<string>;
    readonly visibleText: ReadonlyArray<string>;
  },
) => `A video from a private chat, ${(input.durationMs / 1000).toFixed(1)} seconds long, was looked at in parts. Write the description of the whole video from these notes. You do not see the video itself, so add nothing that is not in them.

${untrustedData("notes", { scenes: input.scenes, observations: input.observations, visibleText: input.visibleText })}

${rules(input.settings)}

${videoMaterial(input)}`;

export const documentPrompt = (input: {
  readonly settings: ArchiveSettings;
  readonly medium: MediumFacts;
  readonly chat: ReadonlyArray<ChatLine>;
  readonly type: string;
  readonly sizeBytes: number;
  readonly text: string;
  readonly strings: boolean;
  readonly pages: ReadonlyArray<number>;
  readonly gaps: ReadonlyArray<string>;
}) => `Describe one file from a private chat for an archive its owner searches later: what it is, who or what it is about, its important contents such as dates, amounts, names and agreements, and what it was sent for. The file was only read, never opened or run.

${rules(input.settings)}
The text below was read from the file by software. visibleText is only for text you read in pictures, so leave it empty when there are none.
${input.pages.length === 0 ? "" : `The pictures show these pages of the document, in this order: ${input.pages.join(", ")}. They have no text of their own, so read it from the pictures.\n`}
${medium(input.medium)}
${untrustedData("file_type", { type: input.type, sizeBytes: input.sizeBytes })}

${
  input.text === ""
    ? "No text could be read from the file."
    : `${input.strings ? "Readable strings found in the binary file; most of them may mean nothing" : "The text of the file"}:\n${untrustedData("file_text", input.text)}`
}
${input.gaps.length === 0 ? "" : `\nName these limits under unreadable, in the language above: ${JSON.stringify(input.gaps)}\n`}
${chat(input.chat)}`;

export const issuesPrompt = (input: {
  readonly settings: ArchiveSettings;
  readonly items: ReadonlyArray<unknown>;
}) => `A chat export was read by a program. Some lines and files could not be assigned. Propose what each one belongs to.

${UNTRUSTED_DATA_RULE}

The kinds:
- unparsed-line: a line that fits no message. "before" and "after" are the entries around it. Say whether it continues the entry before it, is a notice of the messenger, or is a message of its own, and from whom.
- missing-file: an entry that names a file the export does not have under that name.
- ambiguous-file: an entry whose file name fits several files.
- unreferenced-file: a file that no entry names.
"files" are the files that could fit, with a description where one exists.

For every item answer with its id:
- assigned: true only if the material clearly supports one assignment.
- assignment: the proposal and its reason in one or two sentences, in this language: ${input.settings.language}. If assigned is false, say what is missing to decide it.
Never change or complete the original text, and never invent a message or a file.

${untrustedData("items", input.items)}`;
