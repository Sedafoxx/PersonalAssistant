// REMINDERS — the piece that decides whether Nova is trustworthy about TIME.
//
// HIS ASK (2026-10-12, twice): "remind me then e.g. 15:00 or on the 25.10. that i need to do ... then it
// should send me a notification on my phone via app and it needs to be reliable".
//
// WHAT WAS ALREADY THERE: `items.notification_time`, a web-push sender (pushToAll), and a reminder sweep
// inside runNotificationRun. What was MISSING is the part that makes it reliable, and it has nothing to do
// with more code in the sender:
//
//   1. A CRON CANNOT HIT AN ARBITRARY MINUTE. The schedules are fixed (08:00, 20:00, 04:00 …), so a 15:00
//      reminder could only ever arrive at the NEXT run — hours late. No amount of retrying fixes that. The
//      exact minute has to come from something that can hold a timer, and on Android that is the phone
//      itself: the Nova app schedules ONE exact local alarm per reminder
//      (AlarmManager.setExactAndAllowWhileIdle). It fires at the minute, offline, with no Firebase.
//   2. ONE INTENTION, ONE BUZZ. Two channels exist (the phone's alarm and the server push), so each
//      reminder carries a receipt: `scheduled_at` means the phone took it (the server then stays quiet),
//      `notified_at` means the server pushed it (never twice). This file owns both stamps.
//   3. TIME IS LOCAL, STORAGE IS UTC. He says "15:00" and means Vienna. Europe/Vienna shifts by an hour
//      twice a year, so the conversion is done HERE, once, from the zone's real offset on that DATE — never
//      by adding a fixed number of hours somewhere else.
//
// The phone's contract is in NOVA_REMINDERS.md (it lives in the nova-android repo): GET the upcoming list,
// schedule an exact alarm per row, then POST the acknowledgement.

import { createServiceClient } from "./supabase";
import { logicalDay } from "./dates";

/** His zone. The whole point of the conversion below is that "15:00" means this zone, not UTC. */
export const REMINDER_TZ = "Europe/Vienna";

/** The reminder row as the rest of the app reads it. */
export interface Reminder {
  id: string;
  title: string;
  /** UTC instant the reminder fires. */
  at: string;
  /** `YYYY-MM-DDTHH:MM` in Vienna — what he would say out loud, and what the notification shows. */
  local: string;
  /** Local day, for the Today view and for grouping. */
  day: string;
  notified_at: string | null;
  scheduled_at: string | null;
}

interface ReminderRow {
  id: string;
  title: string;
  notification_time: string;
  status: string;
  notified_at: string | null;
  scheduled_at: string | null;
}

/**
 * The zone's offset on a given instant, in minutes — read from the ICU data rather than assumed, because
 * Vienna is +02:00 in July and +01:00 in January and a reminder set across the switch is exactly the case
 * a fixed offset gets wrong.
 */
export function zoneOffsetMinutes(at: Date, timeZone = REMINDER_TZ): number {
  const name =
    new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "longOffset" })
      .formatToParts(at)
      .find((p) => p.type === "timeZoneName")?.value ?? "GMT+00:00";
  const m = /GMT([+-])(\d{2}):(\d{2})/.exec(name);
  if (!m) return 0;
  const sign = m[1] === "-" ? -1 : 1;
  return sign * (Number(m[2]) * 60 + Number(m[3]));
}

/** `YYYY-MM-DDTHH:MM` (local) → the UTC instant, in the ZONE'S offset on that date. */
export function localToUtc(local: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/.exec(local.trim());
  if (!m) return null;
  const [, y, mo, d, h, mi] = m;
  // First guess: treat the wall clock as UTC, then correct by the zone's offset at (approximately) that
  // instant. One correction is enough because no zone switches by more than a couple of hours.
  const asUtc = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi));
  const first = new Date(asUtc - zoneOffsetMinutes(new Date(asUtc)) * 60_000);
  const corrected = new Date(asUtc - zoneOffsetMinutes(first) * 60_000);
  return Number.isNaN(corrected.getTime()) ? null : corrected;
}

/** A UTC instant → `YYYY-MM-DDTHH:MM` in Vienna, i.e. what the reminder says when it arrives. */
export function utcToLocal(iso: string): string {
  const at = new Date(iso);
  const parts = new Intl.DateTimeFormat("sv-SE", {
    timeZone: REMINDER_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(at);
  return parts.replace(" ", "T");
}

/** "heute 15:00" / "morgen 09:00" / "25.10. 09:00" — how a reminder is spoken back to him. */
export function speakTime(iso: string, today = logicalDay()): string {
  const local = utcToLocal(iso);
  const day = local.slice(0, 10);
  const clock = local.slice(11, 16);
  if (day === today) return `heute ${clock}`;
  const tomorrow = new Date(`${today}T00:00:00Z`);
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  if (day === tomorrow.toISOString().slice(0, 10)) return `morgen ${clock}`;
  const [, mo, d] = day.split("-");
  return `${d}.${mo}. ${clock}`;
}

function toReminder(row: ReminderRow): Reminder {
  const local = utcToLocal(row.notification_time);
  return {
    id: row.id,
    title: row.title,
    at: new Date(row.notification_time).toISOString(),
    local,
    day: local.slice(0, 10),
    notified_at: row.notified_at,
    scheduled_at: row.scheduled_at,
  };
}

export interface SetReminderInput {
  title: string;
  /** `YYYY-MM-DDTHH:MM` in Vienna. Mutually exclusive with `in_minutes`. */
  at?: string;
  /** "in 20 Minuten", resolved from NOW — the only reliable way to express a relative reminder, because the
   *  model must not do the arithmetic on a clock it cannot see. */
  in_minutes?: number;
  /** Link the reminder to a task he already has (an item id) instead of creating a new row. */
  item_id?: string;
}

export interface SetReminderResult {
  ok: boolean;
  /** Set when `ok` is false; written for the model to read and repeat to him. */
  error?: string;
  reminder?: Reminder;
  /** The sentence to confirm with — the exact time, because that is the part he must be able to check. */
  confirm?: string;
}

/**
 * Create (or move) a reminder. Everything that can be validated IS validated here, because the failure he
 * would feel is a reminder that never fires: a time in the past, a time he did not mean, or a silent
 * no-op. A past time is refused with the current time in the message so the model can correct itself.
 */
export async function setReminder(input: SetReminderInput, now = new Date()): Promise<SetReminderResult> {
  const db = createServiceClient();
  const title = (input.title ?? "").trim();
  if (!title) return { ok: false, error: "the reminder needs a title (what should it say?)" };

  let at: Date | null = null;
  if (typeof input.in_minutes === "number" && Number.isFinite(input.in_minutes)) {
    const minutes = Math.round(input.in_minutes);
    if (minutes < 1) return { ok: false, error: "in_minutes must be at least 1." };
    if (minutes > 60 * 24 * 366) return { ok: false, error: "in_minutes is over a year away — set a date instead." };
    at = new Date(now.getTime() + minutes * 60_000);
  } else if (input.at) {
    at = localToUtc(input.at);
    if (!at) {
      return {
        ok: false,
        error: `could not read "${input.at}" as a time — use local Vienna time like 2026-10-25T09:00.`,
      };
    }
  } else {
    return { ok: false, error: "the reminder needs a time: `at` (local, YYYY-MM-DDTHH:MM) or `in_minutes`." };
  }

  // A past reminder is a dead reminder. One minute of slack, because "in 1 minute" is legitimate.
  if (at.getTime() < now.getTime() - 60_000) {
    return {
      ok: false,
      error:
        `that time is already past — it is now ${utcToLocal(now.toISOString()).replace("T", " ")} in Vienna. ` +
        `Ask him whether he meant today, tomorrow, or a later date.`,
    };
  }

  const notification_time = at.toISOString();
  const confirm = `Erinnerung: "${title}" — ${speakTime(notification_time, logicalDay(now))}.`;

  if (input.item_id) {
    const { data, error } = await db
      .from("items")
      .update({ notification_time, notified_at: null, scheduled_at: null })
      .eq("id", input.item_id)
      .select("id,title,notification_time,status,notified_at,scheduled_at")
      .maybeSingle();
    if (error || !data) return { ok: false, error: "that item could not be found to remind you about." };
    return { ok: true, reminder: toReminder(data as ReminderRow), confirm };
  }

  // IT ALSO HAS TO BE VISIBLE, or the notification arrives about something he never saw on his day.
  //
  // A reminder for TODAY becomes a row on the day itself, with its clock time — exactly how he would have
  // written it ("15:00 Zahnarzt") — so the Today tab and the buzz agree. A reminder for a later date keeps
  // only its due date: putting tomorrow's 09:00 into today would be a lie about which day it belongs to.
  const local = utcToLocal(notification_time);
  const day = local.slice(0, 10);
  const onToday = day === logicalDay(now);

  const { data, error } = await db
    .from("items")
    .insert({
      type: "todo",
      title,
      status: "active",
      notification_time,
      due_date: day,
      planned_for: onToday ? day : null,
      planned_time: onToday ? local.slice(11, 16) : null,
    })
    .select("id,title,notification_time,status,notified_at,scheduled_at")
    .maybeSingle();
  if (error || !data) return { ok: false, error: error?.message ?? "the reminder could not be stored." };
  return { ok: true, reminder: toReminder(data as ReminderRow), confirm };
}

const REMINDER_COLS = "id,title,notification_time,status,notified_at,scheduled_at";

/**
 * Reminders the SERVER still has to deliver: due, active, not pushed, not taken by the phone.
 *
 * The `scheduled_at is null` clause is the whole reason one intention produces one buzz: once the phone has
 * taken a reminder for its own exact alarm, a server push minutes later would be noise dressed up as safety.
 */
export async function dueReminders(now = new Date()): Promise<Reminder[]> {
  const db = createServiceClient();
  const { data, error } = await db
    .from("items")
    .select(REMINDER_COLS)
    .not("notification_time", "is", null)
    .lte("notification_time", now.toISOString())
    .is("notified_at", null)
    .is("scheduled_at", null)
    .eq("status", "active")
    .order("notification_time", { ascending: true });
  if (error) throw new Error(error.message);
  return ((data ?? []) as ReminderRow[]).map(toReminder);
}

/**
 * What the PHONE pulls: everything still alive from `now` onwards, plus anything overdue in the last 24h
 * that it has not taken yet — so a phone that was off all day still gets yesterday's reminder on the next
 * sync instead of losing it.
 */
export async function upcomingReminders(now = new Date(), days = 30): Promise<Reminder[]> {
  const db = createServiceClient();
  const until = new Date(now.getTime() + days * 86_400_000).toISOString();
  const since = new Date(now.getTime() - 86_400_000).toISOString();
  const { data, error } = await db
    .from("items")
    .select(REMINDER_COLS)
    .not("notification_time", "is", null)
    .gte("notification_time", since)
    .lte("notification_time", until)
    .eq("status", "active")
    .order("notification_time", { ascending: true });
  if (error) throw new Error(error.message);
  return ((data ?? []) as ReminderRow[]).map(toReminder);
}

/** The server has pushed it. Idempotent: a second call is a no-op, not a second notification. */
export async function markNotified(id: string, when = new Date()): Promise<boolean> {
  const db = createServiceClient();
  const { data } = await db
    .from("items")
    .update({ notified_at: when.toISOString() })
    .eq("id", id)
    .is("notified_at", null)
    .select("id");
  return !!data && data.length > 0;
}

/** The phone has taken it for an exact alarm. From here on the server stays quiet about this reminder. */
export async function markScheduled(ids: string[], when = new Date()): Promise<number> {
  if (ids.length === 0) return 0;
  const db = createServiceClient();
  const { data } = await db
    .from("items")
    .update({ scheduled_at: when.toISOString() })
    .in("id", ids)
    .select("id");
  return (data ?? []).length;
}

/**
 * Reminders whose moment falls inside a window — what the WEEK GRID renders.
 *
 * Separate from `upcomingReminders`, which answers "what is still alive from now" for the phone. The grid
 * asks a different question: "what happens between Monday and Sunday", including days that are already past.
 */
export async function remindersInRange(from: string, to: string): Promise<Reminder[]> {
  const db = createServiceClient();
  const start = localToUtc(`${from}T00:00`);
  const end = localToUtc(`${to}T23:59`);
  if (!start || !end) return [];
  const { data, error } = await db
    .from("items")
    .select(REMINDER_COLS)
    .not("notification_time", "is", null)
    .gte("notification_time", start.toISOString())
    .lte("notification_time", end.toISOString())
    .order("notification_time", { ascending: true });
  if (error) throw new Error(error.message);
  return ((data ?? []) as ReminderRow[]).map(toReminder);
}

/** The next few reminders, for the Today view and for "was habe ich heute noch vor". */
export async function nextReminders(limit = 5, now = new Date()): Promise<Reminder[]> {
  const db = createServiceClient();
  const { data, error } = await db
    .from("items")
    .select(REMINDER_COLS)
    .not("notification_time", "is", null)
    .gte("notification_time", new Date(now.getTime() - 60_000).toISOString())
    .eq("status", "active")
    .order("notification_time", { ascending: true })
    .limit(limit);
  if (error) throw new Error(error.message);
  return ((data ?? []) as ReminderRow[]).map(toReminder);
}

/**
 * Removing a reminder from the grid — and the rule is not obvious, so it is written down:
 *
 *   · a row that exists ONLY because of the reminder (no goal, no habit tag) is DELETED: he put a reminder
 *     on the calendar and then removed it, and leaving a hollow todo behind would be clutter he never asked
 *     for;
 *   · a row that is a goal's own task keeps the row and merely loses the alarm — that task is the streak's
 *     evidence, and a calendar edit must never erase it.
 */
export async function removeReminder(id: string): Promise<"deleted" | "cancelled"> {
  const db = createServiceClient();
  const { data } = await db.from("items").select("id,goal_id,tags").eq("id", id).maybeSingle();
  const row = data as { goal_id: string | null; tags: string[] | null } | null;
  if (!row) return "cancelled";

  const isOwnTask = !!row.goal_id || (row.tags ?? []).includes("habit");
  if (isOwnTask) {
    await cancelReminder(id);
    return "cancelled";
  }
  await db.from("items").delete().eq("id", id);
  return "deleted";
}

/** Cancel a reminder: the time is cleared, the task (if it was one) stays. */
export async function cancelReminder(id: string): Promise<boolean> {
  const db = createServiceClient();
  const { data } = await db
    .from("items")
    .update({ notification_time: null, notified_at: null, scheduled_at: null })
    .eq("id", id)
    .select("id");
  return !!data && data.length > 0;
}

export interface ActionedReminder {
  id: string;
  title: string;
  /** The item's status AFTER the action ("done" when it was a todo). */
  status: string;
  /** True when the underlying item was a todo and is now finished — i.e. it left the day as well. */
  completed: boolean;
}

/**
 * DONE — he handled the reminder, so it must never buzz again (2026-10-25).
 *
 * HIS WORDS: "Dimi wünscht sich bei Reminders einen 'Done'- und 'Snooze'-Button, weil die Erinnerung sonst immer
 * wieder kommt und sich nicht quittieren lässt."
 *
 * He was describing a mechanism gap, and this file had it: there was `cancel` (clears the time — the reminder
 * vanishes as if it never existed) and `remove` (deletes or cancels), but nothing that means "handled". So the
 * phone's notification had no way to report back, the row stayed `active` with a time in the past, and the
 * server's safety net — the one built for "the phone was off for a day" — re-pushed it on the next sync. One
 * intention, one buzz was true of the push logic and false of his experience.
 *
 * TWO DIFFERENT THINGS BECOME "DONE", and the difference is deliberate:
 *   · a TODO → the task itself is finished (`status = "done"`), because "erledigt" means he did the thing;
 *   · a NOTE or an idea that carried a time → only the ALARM is retired; marking a thought "done" would be
 *     inventing an outcome he never claimed.
 * In both cases `notification_time` is cleared and both receipts are reset, which is what makes the row
 * invisible to `dueReminders`, `upcomingReminders` and `nextReminders` — no second buzz from any path.
 */
export async function completeReminder(id: string): Promise<ActionedReminder | null> {
  const db = createServiceClient();
  const { data: found } = await db.from("items").select("id,type,title").eq("id", id).maybeSingle();
  const row = found as { id: string; type: string; title: string } | null;
  if (!row) return null;

  const completed = row.type === "todo";
  const { data, error } = await db
    .from("items")
    .update({
      notification_time: null,
      notified_at: null,
      scheduled_at: null,
      ...(completed ? { status: "done" } : {}),
    })
    .eq("id", id)
    .select("id,title,status")
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;

  const after = data as { id: string; title: string; status: string };
  return { id, title: after.title, status: after.status, completed };
}

export interface SnoozedReminder {
  id: string;
  title: string;
  /** The new UTC instant. */
  at: string;
  /** The same instant in Vienna, `YYYY-MM-DDTHH:MM`, so the notification needs no zone maths. */
  local: string;
  /** "heute 15:10" — how it is spoken back. */
  when: string;
  minutes: number;
}

/**
 * SNOOZE — "not now, in N minutes" (2026-10-25).
 *
 * The phone's alarm buttons are the only place a snooze can be started, but the TIME has to move on the server:
 * the app re-reads this window on its next sync, so moving `notification_time` here is what makes the new alarm
 * appear. Both receipts are reset on purpose — `scheduled_at` because the alarm that was armed is being replaced
 * (the app must cancel it locally, see NOVA_REMINDERS.md), and `notified_at` because the reminder is due again
 * in the future and the server may push it if the phone never comes back.
 *
 * The window is clamped to 1…1440 minutes: a snooze into the past would fire instantly and a snooze of a year is
 * a cancellation pretending to be a postpone.
 */
export async function snoozeReminder(
  id: string,
  minutes = 10,
  now = new Date()
): Promise<SnoozedReminder | null> {
  const db = createServiceClient();
  // `Number(0) || 10` was the first version and it was wrong: 0 is a legitimate input ("as soon as possible"),
  // and a falsy check silently turned it into the default. The test caught it — 27 said "0 → 1 min" and got 10.
  const raw = Number(minutes);
  const clamped = Math.max(1, Math.min(1440, Math.round(Number.isFinite(raw) ? raw : 10)));
  const at = new Date(now.getTime() + clamped * 60_000).toISOString();

  const { data, error } = await db
    .from("items")
    .update({ notification_time: at, notified_at: null, scheduled_at: null })
    // Only a live reminder may be postponed: a task he has already finished must not be resurrected by a stale
    // notification he taps out of habit.
    .eq("id", id)
    .eq("status", "active")
    .select("id,title,notification_time")
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;

  const row = data as { id: string; title: string; notification_time: string };
  return {
    id,
    title: row.title,
    at,
    local: utcToLocal(at),
    when: speakTime(at),
    minutes: clamped,
  };
}
