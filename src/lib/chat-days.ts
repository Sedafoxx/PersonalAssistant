// THE DAY DIVIDERS IN THE CHAT (2026-10-06).
//
// His ask: "when a new day starts, could you insert a little date separator like in whats app in the chat?"
//
// Now that the thread never ends (the New-chat button is gone), the transcript runs across days, and where
// one day ends and the next begins is invisible: "yesterday you said" and "an hour ago you said" look
// identical in a wall of bubbles. WhatsApp's answer is a small centred label the first time the day changes,
// and it is the right answer here for the same reason it is right there — it is orientation, not content.
//
// THE DAY IS THE APP'S OWN DAY, not the calendar's: logicalDay() starts a day at 04:00, so a message at 01:30
// belongs to the previous day — exactly like his reflection and his todos. A 02:00 conversation should not
// read as a new day just because the clock rolled over while he was still awake.
//
// MESSAGES WITHOUT A TIMESTAMP INHERIT THE PREVIOUS ONE'S DAY. That is not a fallback, it is the correct
// rule: the turns he sends are appended locally without a fetch, so they have no server timestamp, and they
// plainly belong to the day of the turn before them. A live session therefore never invents a divider
// mid-conversation — and the divider appears when the NEXT message from an earlier-stored session arrives.

import { logicalDay, todayLocal } from "./dates";
import { turnDay } from "./brief-day";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

/** Shift a YYYY-MM-DD label by whole calendar days. Via Date, so month ends and DST take care of themselves. */
function shiftDay(day: string, delta: number): string {
  const [y, m, d] = day.split("-").map(Number);
  return todayLocal(new Date(y, m - 1, d + delta));
}

/** "Today", "Yesterday", or the way a person writes a date: "Mon, 5 Oct". */
export function dayDividerLabel(day: string, today: string, yesterday: string): string {
  if (day === today) return "Today";
  if (day === yesterday) return "Yesterday";
  const [y, m, d] = day.split("-").map(Number);
  if (!y || !m || !d) return day;
  const weekday = WEEKDAYS[new Date(y, m - 1, d).getDay()] ?? "";
  return `${weekday}, ${d} ${MONTHS[m - 1] ?? ""}`.trim();
}

/** Which app-day an ISO timestamp falls in — the divider's own rule, exposed so windows can share it. */
export function dayOf(at: string | null | undefined): string | null {
  return turnDay(at);
}

/**
 * The DAY that begins a "last N days" window, on the SAME 04:00 boundary the dividers use.
 *
 * One boundary for three things that used to disagree: the labels in the UI (app-days), the model's
 * context window (a raw count of 40 turns, which could span a fortnight) and any review fetch (a raw
 * `now - N*24h`, which splits a night at midnight). "The last 2 days" should mean one thing everywhere.
 */
export function dayWindowStart(days: number, now: Date = new Date()): string {
  return shiftDay(logicalDay(now), -(Math.max(1, Math.ceil(days)) - 1));
}

/** Keeps the messages from the last `days` app-days. Untimed (just-sent) turns always stay. */
export function withinLastDays<T extends { at?: string | null }>(
  messages: T[],
  days: number,
  now: Date = new Date()
): T[] {
  const start = dayWindowStart(days, now);
  return messages.filter((m) => {
    const day = turnDay(m.at);
    return day === null || day >= start;
  });
}

/**
 * What to show ABOVE each message: a label the first time the day changes, null for every other message.
 *
 * Pure, and takes `now` as an argument, so the whole thing is testable without a browser or a clock.
 */
export function dayDividerLabels(
  messages: { at?: string | null }[],
  now: Date = new Date()
): (string | null)[] {
  const today = logicalDay(now);
  const yesterday = shiftDay(today, -1);

  let lastDay: string | null = null;
  return messages.map((m) => {
    // Untimed (a turn just sent from this screen) belongs to the day of the turn before it.
    const day = turnDay(m.at) ?? lastDay;
    if (!day || day === lastDay) return null;
    lastDay = day;
    return dayDividerLabel(day, today, yesterday);
  });
}
