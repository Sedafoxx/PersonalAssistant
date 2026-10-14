// THE WEEK — one shape for four different stores (2026-10-14).
//
// His ask: "in the calendar i actually want a week view Monday to Sunday ... i wanna be able to add items like
// slots via click and then a dialog box appears like in google cal ... and then i can insert reminders and
// todos and options or like optional events".
//
// FOUR THINGS LAND ON A WEEK, and they live in four places:
//   · a TERMIN (a real appointment)   → Google Calendar, via lib/calendar
//   · a TODO (today's plan)          → items with planned_for + planned_time
//   · an ERINNERUNG (a reminder)     → items with notification_time (the exact phone alarm)
//   · an OPTION (a maybe)            → event_options, the dashed chip that must never look like a booking
//
// The grid must not know any of that. So this file is the ONE place that reads the four sources and hands
// back a single list of `Slot`s, and the ONE place a slot's kind is translated back into the right write. Two
// mappings (in and out) in one file is the difference between a calendar that can grow a fifth kind and five
// components that each half-know the rules.
//
// THE TRAP THIS FILE EXISTS TO AVOID: a reminder for TODAY lies in `items` with `planned_for = today` (that
// is what makes it visible on the day), so a naive todos query returns it a second time and the grid shows
// the same intention twice — once as a todo and once as a reminder. Todos therefore EXCLUDE anything with a
// notification time; a reminder is a reminder.

import { listEventsInRange } from "./calendar";
import { createServiceClient } from "./supabase";
import { remindersInRange, utcToLocal, type Reminder } from "./reminders";
import { listOptions, type EventOption } from "./options";

/** What a block on the grid IS. The four kinds his dialog can create. */
export type SlotKind = "event" | "todo" | "reminder" | "option";

export interface Slot {
  id: string;
  kind: SlotKind;
  title: string;
  /** `YYYY-MM-DD`, local. */
  day: string;
  /** `HH:MM` local, or null for an untimed block (a whole-day todo, an all-day event). */
  start: string | null;
  /** `HH:MM` local, or null when it has no end. */
  end: string | null;
  allDay: boolean;
  /** A todo that is ticked, or an option he has attended/skipped. Rendered faded, kept visible. */
  finished: boolean;
  /** Kind-specific extras the dialog needs to edit the thing it opened. */
  meta: {
    htmlLink?: string | null;
    location?: string | null;
    optionKind?: string;
    optionStatus?: string;
    note?: string | null;
    /** The UTC instant a reminder fires — what the dialog edits. */
    at?: string;
    /** True when the reminder was already delivered (the buzz is spent). */
    delivered?: boolean;
  };
}

interface TodoRow {
  id: string;
  title: string;
  planned_for: string | null;
  planned_time: string | null;
  status: string;
}

export interface WeekWindow {
  from: string;
  to: string;
  slots: Slot[];
  /** False when Google is not linked (or the token lapsed) — appointments are simply absent, not an error. */
  connected: boolean;
  reason?: string;
}

const hhmm = (value: string | null | undefined): string | null => (value ? value.slice(0, 5) : null);

/** Google → slot. An all-day event has a plain date and no clock. */
function eventSlot(e: {
  id: string;
  title: string;
  start: string | null;
  end: string | null;
  allDay: boolean;
  location?: string | null;
  htmlLink?: string | null;
}): Slot | null {
  if (!e.start) return null;
  if (e.allDay) {
    return {
      id: e.id,
      kind: "event",
      title: e.title,
      day: e.start.slice(0, 10),
      start: null,
      end: null,
      allDay: true,
      finished: false,
      meta: { location: e.location ?? null, htmlLink: e.htmlLink ?? null },
    };
  }
  const start = new Date(e.start);
  if (Number.isNaN(start.getTime())) return null;
  const end = e.end ? new Date(e.end) : null;
  // THE LOCAL DAY OF THE START, not the UTC one: an appointment at 00:30 belongs to the day he is living.
  const localStart = utcToLocal(start.toISOString());
  return {
    id: e.id,
    kind: "event",
    title: e.title,
    day: localStart.slice(0, 10),
    start: localStart.slice(11, 16),
    end: end && !Number.isNaN(end.getTime()) ? utcToLocal(end.toISOString()).slice(11, 16) : null,
    allDay: false,
    finished: false,
    meta: { location: e.location ?? null, htmlLink: e.htmlLink ?? null },
  };
}

/** A reminder → slot, positioned at the minute it fires. */
function reminderSlot(r: Reminder): Slot {
  const local = utcToLocal(r.at);
  return {
    id: r.id,
    kind: "reminder",
    title: r.title,
    day: local.slice(0, 10),
    start: local.slice(11, 16),
    end: null,
    allDay: false,
    finished: !!r.notified_at,
    meta: { at: r.at, delivered: !!r.notified_at },
  };
}

/** An option → slot. Kept visibly different from an appointment all the way through (see CalendarPanel). */
function optionSlot(o: EventOption): Slot {
  return {
    id: o.id,
    kind: "option",
    title: o.title,
    day: o.day,
    start: hhmm(o.start_time),
    end: hhmm(o.end_time),
    allDay: !o.start_time,
    finished: o.status === "attended" || o.status === "skipped",
    meta: {
      optionKind: o.kind,
      optionStatus: o.status,
      location: o.location ?? null,
      note: o.note ?? null,
      htmlLink: null,
    },
  };
}

/**
 * EVERYTHING in a window, in one list. Every source is best-effort: a failure leaves that KIND out and says
 * so (`reason`), instead of blanking a week he is looking at. Google being unlinked is the normal case, not
 * an error — options and todos live in our own database and must render regardless.
 */
export async function getWeek(from: string, to: string): Promise<WeekWindow> {
  const slots: Slot[] = [];
  let connected = true;
  let reason: string | undefined;

  try {
    const events = await listEventsInRange(from, to);
    for (const e of events) {
      const slot = eventSlot(e);
      if (slot) slots.push(slot);
    }
  } catch (err) {
    connected = false;
    reason = err instanceof Error ? err.message : String(err);
  }

  try {
    slots.push(...(await listOptions({ from, to })).map(optionSlot));
  } catch {
    // options unreadable: the week still renders the rest
  }

  try {
    const db = createServiceClient();
    const { data } = await db
      .from("items")
      .select("id,title,planned_for,planned_time,status")
      .eq("type", "todo")
      .gte("planned_for", from)
      .lte("planned_for", to)
      .in("status", ["active", "done"])
      // A reminder carries a planned_for on the day it is for; excluding it here is what stops the same
      // intention appearing twice (see the note at the top of this file).
      .is("notification_time", null);
    for (const row of (data ?? []) as TodoRow[]) {
      if (!row.planned_for) continue;
      slots.push({
        id: row.id,
        kind: "todo",
        title: row.title,
        day: row.planned_for,
        start: hhmm(row.planned_time),
        end: null,
        allDay: !row.planned_time,
        finished: row.status === "done",
        meta: {},
      });
    }
  } catch {
    // todos unreadable: same rule
  }

  try {
    slots.push(...(await remindersInRange(from, to)).map(reminderSlot));
  } catch {
    // reminders unreadable: same rule
  }

  return { from, to, slots, connected, reason };
}

/** Monday of the week a day falls in — the grid always starts on a Monday, like a paper calendar. */
export function mondayOf(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  const offset = (d.getUTCDay() + 6) % 7; // Mon=0 … Sun=6
  d.setUTCDate(d.getUTCDate() - offset);
  return d.toISOString().slice(0, 10);
}

/** The seven days of that week, Monday first. */
export function weekDays(monday: string): string[] {
  const out: string[] = [];
  const d = new Date(`${monday}T00:00:00Z`);
  for (let i = 0; i < 7; i++) {
    out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}
