import { useGT } from "gt-react";
import { Fragment, useLayoutEffect, useState, type ReactNode } from "react";

import {
  advanceLiveTranscript,
  EMPTY_LIVE_TRANSCRIPT,
  type LiveWord,
} from "../../speech/liveTranscript";

/** Runs of ordinary words share one text node, so a long dictation stays a handful of elements. */
function renderWords(words: ReadonlyArray<LiveWord>): ReactNode[] {
  const nodes: ReactNode[] = [];
  let run = "";
  let runKey = 0;
  const endRun = () => {
    if (run) nodes.push(<Fragment key={runKey}>{run}</Fragment>);
    run = "";
  };
  for (const word of words) {
    if (!word.revised) {
      if (!run) runKey = word.id;
      run += word.lead + word.text;
      continue;
    }
    endRun();
    nodes.push(
      <Fragment key={word.id}>
        {word.lead}
        <span
          data-live-transcript-revised=""
          className="animate-live-transcript-revision rounded-xs box-decoration-clone"
        >
          {word.text}
        </span>
      </Fragment>,
    );
  }
  endRun();
  return nodes;
}

/**
 * Dictated words as plain text while they are still being heard. A word the transcription revises
 * lights up once. Screen readers stay silent: the microphone would record them.
 */
export function LiveTranscript({
  text,
  onTextShown,
}: {
  text: string;
  /** Runs after new words are in the document and before they are painted. */
  onTextShown?: (() => void) | undefined;
}) {
  const gt = useGT();
  const [transcript, setTranscript] = useState(() =>
    advanceLiveTranscript(EMPTY_LIVE_TRANSCRIPT, text),
  );
  if (transcript.text !== text) setTranscript(advanceLiveTranscript(transcript, text));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- lets the surrounding scroller follow the words just written to the DOM
  useLayoutEffect(() => {
    onTextShown?.();
  });
  return (
    <span role="status" aria-live="off" aria-label={gt`Live transcription`} dir="auto">
      {renderWords(transcript.words)}
    </span>
  );
}
