import { makeBetterT3MessageStart } from "./messageStart.ts";
import { makeBetterT3ThreadFields } from "./threadFields.ts";
import { makeBetterT3ThreadHistory } from "./threadHistory.ts";

/** What the fork adds while a thread is created, forked, delegated to or sent a message. */
export const makeBetterT3Threads = (
  tools: Parameters<typeof makeBetterT3MessageStart>[0] &
    Parameters<typeof makeBetterT3ThreadHistory>[0],
) => ({
  ...makeBetterT3ThreadFields(tools),
  ...makeBetterT3ThreadHistory(tools),
  startMessage: makeBetterT3MessageStart(tools),
});
