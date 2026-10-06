// WHEN THE DAILY BRIEF COMES BACK, now that the thread never ends (2026-10-06).
//
// His call: "i will never start a new chat, right? we will do one thread? then we can remove the new chat
// button?" — and that is right, because one thread is already what the app BUILDS: the model reads only the
// last 40 turns (getConversationTurns), while the durable things (facts, registers, the compacted memory)
// live outside the transcript. A thread that never ends does not grow the context, it just keeps its tail.
//
// The button, though, was doing a second job nobody asked it to do: it was the trigger for the daily brief.
// The brief showed only in a conversation with no history ("a new chat is the daily case this brief exists
// for"), so removing the button alone would have meant the brief never appeared again after the first day —
// a silent loss of a feature, caused by deleting a button.
//
// So the trigger moves from the CHAT to the DAY, which is what "today's brief" always meant:
//
//   - once per logical day per device (a marker, because a page reload is not a new day);
//   - and if the thread already has a turn from today, the day was already greeted — reopening the app at
//     18:00 must not re-greet him with this morning's brief as if nothing had happened since.
//
// The rule is a pure function with the days passed in, so it can be tested without a browser, a clock or a
// conversation: the panel does the storing, this decides.

import { logicalDay } from "./dates";

/** Where the device remembers that it already greeted him today. */
export const BRIEF_DAY_KEY = "brief_day";

/**
 * Which logical day a stored turn belongs to, or null when there is no usable timestamp.
 *
 * A turn at 01:30 counts as the PREVIOUS day, because the app's day starts at 04:00 (lib/dates.ts) — the
 * same reason his reflection is filed under the day that just ended.
 */
export function turnDay(at: string | null | undefined): string | null {
  if (!at) return null;
  const parsed = new Date(at);
  if (Number.isNaN(parsed.getTime())) return null;
  return logicalDay(parsed);
}

export function shouldShowBrief(opts: {
  /** Today's logical day, computed by the caller (the browser's own clock). */
  today: string;
  /** The logical day of the thread's newest turn, or null when the thread is empty. */
  lastTurnDay: string | null;
  /** The day this device last showed a brief, or null if it never has. */
  lastBriefedDay: string | null;
}): boolean {
  // Already greeted today here: a reload, or a second visit, is not a new day.
  if (opts.lastBriefedDay === opts.today) return false;

  // An empty thread always gets one. This is the fresh-install case, and the case the old rule covered.
  if (opts.lastTurnDay === null) return true;

  // History from an earlier day: this visit IS the start of a new day, which is exactly the case the
  // deleted button used to cover.
  return opts.lastTurnDay !== opts.today;
}
