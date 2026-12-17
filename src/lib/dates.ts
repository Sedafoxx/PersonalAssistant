// Pure, client-safe date helpers for the "Until When" countdown.
//
// This module must never import anything from the server (no Supabase), since
// it is imported by client components. It only does calendar-day arithmetic.

/**
 * The calendar day a due date MEANS, in his zone, whatever shape the value arrives in.
 *
 * WHY THIS EXISTS — the bug he reported twice on 2026-10-03 ("Es gibt Müll entsorgen als To-Do, aber es
 * war nicht in meinem Today Tab"): `due_date` is a timestamptz, so PostgREST hands back
 * "2026-10-03T12:00:00+00:00" for some rows and "2026-10-03" for others (a date literal becomes midnight).
 * Every consumer compared those to a day string with < or <=, which is a STRING comparison:
 *
 * "2026-10-03T12:00:00+00:00" <= "2026-10-03"   →   false
 * "2026-10-02T00:00:00+00:00" <= "2026-10-03"   →   true   ← the day digits differ early, so this one works
 *
 * So the failure was not random, it was EXACTLY TODAY: a deadline due today is a prefix of itself plus
 * more characters, and therefore "greater" and hidden — while genuinely overdue items slipped through by
 * luck of the earlier digit. That is why he reported a task due TODAY ("Wohnung aufräumen") as missing and
 * never complained about the overdue ones: the net worked for everything except the day he was living.
 *
 * The same regex-anchored parsing made daysUntil return null for timestamps, so no countdown ever appeared
 * on any of them either — a second symptom of the same mistake, fixed in the same place.
 *
 * Also the reason this returns HIS local day rather than the UTC one: a deadline at 23:30 on the 2nd is
 * still the 2nd to him, and 00:30 on the 3rd is the 3rd — which the raw UTC date part gets wrong twice a day.
 */
export function dueDay(value: string | Date | null | undefined): string | null {
  if (value == null) return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : todayLocal(value);
  }
  const raw = String(value).trim();
  if (!raw) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw; // already a plain calendar day
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? null : todayLocal(parsed);
}

// Builds a local-midnight Date from either shape, or null when the input is not a real day. Parsing the
// parts by hand (rather than `new Date("YYYY-MM-DD")`, which is UTC) keeps the day in the user's zone.
function parseLocalDay(value: string | null | undefined): Date | null {
  const day = dueDay(value);
  if (!day) return null;
  const [year, month, dayNum] = day.split("-").map(Number);
  const date = new Date(year, month - 1, dayNum);
  // Reject rollovers like 2026-02-31 → Mar 3, which would silently lie.
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== dayNum) {
    return null;
  }
  return date;
}

// The local calendar day of an arbitrary Date, as local midnight.
function startOfLocalDay(from: Date): Date {
  return new Date(from.getFullYear(), from.getMonth(), from.getDate());
}

// Whole calendar days between two local-midnight Dates. DST-safe because both
// operands are anchored to local midnight; round() absorbs the off-by-hour that
// a 23- or 25-hour day introduces.
function calendarDiffDays(from: Date, to: Date): number {
  const MS_PER_DAY = 24 * 60 * 60 * 1000;
  return Math.round((to.getTime() - from.getTime()) / MS_PER_DAY);
}

// Days until `due`, in LOCAL calendar days: 0 today, positive future, negative
// overdue, null for a missing or invalid date. A task due tomorrow reads 1 even
// at 23:30 because the comparison is on calendar days, not raw milliseconds.
export function daysUntil(due: string | null, from?: Date): number | null {
  const target = parseLocalDay(due);
  if (!target) return null;
  const base = startOfLocalDay(from ?? new Date());
  return calendarDiffDays(base, target);
}

// Human countdown for a due date. Returns null when there is no valid date.
export function countdownLabel(due: string | null, from?: Date): string | null {
  const days = daysUntil(due, from);
  if (days === null) return null;
  if (days === 0) return "Due today";
  if (days === 1) return "Due tomorrow";
  if (days > 1) return `Due in ${days} days`;
  if (days === -1) return "1 day overdue";
  return `${Math.abs(days)} days overdue`;
}

// True when a deadline is overdue, today, or within `withinDays` (default 2).
// An invalid/absent date is never "due soon".
export function isDueSoon(
  due: string | null,
  withinDays = 2,
  from?: Date
): boolean {
  const days = daysUntil(due, from);
  if (days === null) return false;
  return days <= withinDays;
}

// The user's LOCAL calendar day as YYYY-MM-DD (Europe/Vienna).
//
// This is the SINGLE definition of "today" for the whole app. It used to exist
// three times with three different answers: day.ts anchored to Vienna, coach.ts
// used getTimezoneOffset() (which is UTC on a Vercel server), and reflection.ts
// sliced a UTC ISO string. Between 22:00 and 24:00 UTC that is 00:00-02:00 in
// Vienna, so the coach's "today" and the Today window's "today" were different
// days and a late-evening check-in was filed under yesterday. Formatting in the
// target zone is what makes the day boundary correct regardless of where the
// server runs or how the browser's clock is set.
export function todayLocal(date: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

/**
 * `day` moved by whole calendar days, as YYYY-MM-DD. Pure.
 *
 * UTC arithmetic on a plain date, so it cannot drift across a DST change and cannot depend on the runtime's zone —
 * which is what a day string deserves. Added 2026-12-08 for the calendar's DAY view, where ‹ › step one day.
 */
export function shiftIsoDay(day: string, delta: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

/**
 * The Monday of the week containing `day` — the calendar's first column, and the key the week route expects. Pure.
 *
 * The calendar client needs it (the day view must know which week to load when it steps past a Sunday), and it must
 * not import lib/day.ts or lib/affirmation-day.ts for one line of arithmetic: those read a database.
 */
export function weekMonday(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  const offset = (d.getUTCDay() + 6) % 7; // Mon = 0 … Sun = 6
  return shiftIsoDay(day, -offset);
}

/** The zone every day boundary in this app is anchored to. */
const TZ = "Europe/Vienna";

/**
 * The hour at which a new day starts, locally.
 *
 * Someone who is up at 1am reflecting on "today" means the day that just ended,
 * not the one the calendar has already flipped to. Treating the small hours as
 * the previous day is what stops a late reflection from being filed against
 * tomorrow and leaving today's streak empty. Four is late enough for a real night
 * owl and early enough that it never touches a normal morning.
 */
export const DAY_START_HOUR = 4;

/** The user's LOCAL hour (0-23) in {@link TZ}. */
function localHour(date: Date): number {
  return Number(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: TZ,
      hour: "2-digit",
      hourCycle: "h23",
    }).format(date)
  );
}

/**
 * The day the user is LIVING, as YYYY-MM-DD — the one day function the whole app
 * should use.
 *
 * Before {@link DAY_START_HOUR} this is the PREVIOUS calendar day: at 01:00 on
 * the 16th the user is still finishing the 15th, so their reflection, their mood
 * and their "today" all belong to the 15th. Use this wherever a day is recorded.
 * `todayLocal()` remains for the rare place a true calendar date is meant (a due
 * date, for instance).
 *
 * It exists because the app used to have several different answers to "what day
 * is it": a UTC slice, the server's own zone, and the browser's. That is how a
 * reflection written at 00:30 got filed on the wrong day and why a late evening
 * reflection "would not let me reflect for the day before".
 */
export function logicalDay(date: Date = new Date()): string {
  const calendar = todayLocal(date);
  if (localHour(date) >= DAY_START_HOUR) return calendar;

  const [y, m, d] = calendar.split("-").map(Number);
  const prev = new Date(Date.UTC(y, m - 1, d));
  prev.setUTCDate(prev.getUTCDate() - 1);
  return prev.toISOString().slice(0, 10);
}

/**
 * THE DAY A REFLECTION GOES TO (2026-12-17, a live bug at 00:42).
 *
 * "yesterday" and "tomorrow" are ordinary words; the logical day is only the default when no day is named.
 * Computing "yesterday" from the LOGICAL day was wrong: before 04:00 the logical day IS already the day that
 * just ended, so a reflection on the 16th sent as day:"yesterday" landed a SECOND copy on the 15th — a day he
 * never reflected on. `yesterday` is the calendar day before today; `tomorrow` is the day after the one he is
 * living (at 00:42 on the 17th that is the 17th, not the 18th). Pure: both days come in as arguments.
 */
export function resolveReflectionDay(dayArg: unknown, logical: string, calendar: string): string {
  const shift = (from: string, days: number): string => {
    const [y, m, d] = from.split("-").map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    dt.setUTCDate(dt.getUTCDate() + days);
    return dt.toISOString().slice(0, 10);
  };
  const arg = String(dayArg ?? "").trim().toLowerCase();
  if (arg === "yesterday") return shift(calendar, -1);
  if (arg === "tomorrow") return shift(logical, 1);
  if (/^\d{4}-\d{2}-\d{2}$/.test(arg)) return arg;
  return logical;
}

// --- what time it is, for something that has to give advice ---------------

/** The clock as the user experiences it: the time, the weekday, and both notions of "day". */
export interface LocalNow {
  /** Wall clock in {@link TZ}, 0-23 and 0-59. */
  hour: number;
  minute: number;
  /** "Thursday". */
  weekday: string;
  /** The true calendar day, YYYY-MM-DD. */
  calendarDay: string;
  /** The day he is LIVING (see {@link logicalDay}) — before 04:00, the previous day. */
  day: string;
}

export function localNow(date: Date = new Date()): LocalNow {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    weekday: "long",
  }).formatToParts(date);
  const pick = (type: string): string => parts.find((p) => p.type === type)?.value ?? "";
  const calendarDay = `${pick("year")}-${pick("month")}-${pick("day")}`;
  return {
    hour: Number(pick("hour")),
    minute: Number(pick("minute")),
    weekday: pick("weekday"),
    calendarDay,
    day: logicalDay(date),
  };
}

/**
 * Which part of the day it is, named the way plans are actually made.
 *
 * The boundaries are HIS rhythm rather than the dictionary's: he is up around 07:00, reflects
 * around 21:30, and is often still awake past midnight — which is exactly why the logical day
 * starts at 04:00. A plan offered at 22:00 that opens with a workout is not a scheduling mistake;
 * it is a plan made by something that did not know what time it was.
 */
export type DayPhase =
  | "night"
  | "early morning"
  | "morning"
  | "midday"
  | "afternoon"
  | "evening"
  | "late evening";

export function partOfDay(hour: number): DayPhase {
  if (hour < 4) return "night";
  if (hour < 7) return "early morning";
  if (hour < 11) return "morning";
  if (hour < 14) return "midday";
  if (hour < 18) return "afternoon";
  if (hour < 21) return "evening";
  return "late evening";
}

/**
 * The context block that gives the assistant a sense of day and time.
 *
 * Pure and exported so the boundaries AND the wording can be checked without a model call: the
 * phrasing IS the behaviour here, the same way feedbackLabel() works for the feed. The last line
 * is not decoration — every one of these phases changes what advice is honest, and the model has
 * no other way to know which one it is in.
 */
export function dayPhaseLine(date: Date = new Date()): string {
  const now = localNow(date);
  const phase = partOfDay(now.hour);
  const clock = `${String(now.hour).padStart(2, "0")}:${String(now.minute).padStart(2, "0")}`;
  const weekend = now.weekday === "Saturday" || now.weekday === "Sunday";

  const meaning: Record<DayPhase, string> = {
    night:
      "the middle of the night. The day he is living is the one that just ended — do not open a new " +
      "day, and keep anything you suggest to what he can do in the next few minutes.",
    "early morning":
      "very early; the day is just beginning. The morning check-in and the day's plan belong here.",
    morning: "morning. A whole day is still ahead, and the workday is starting.",
    midday:
      "the middle of the day. Half of it is gone — plan what is LEFT rather than what had been meant " +
      "for this morning, and do not offer a morning slot.",
    afternoon:
      "the afternoon. What remains is the evening, so anything needing a full working day belongs to " +
      "tomorrow.",
    evening:
      "the evening, and the workday is over. Today's list should hold only what can still happen " +
      "tonight; anything with real effort belongs to tomorrow.",
    "late evening":
      "late evening: the reflection window is now and the day is nearly closed. Nothing that needs " +
      "energy should be added to today.",
  };

  return (
    "## Right now\n" +
    `It is ${clock} on ${now.weekday}, ${now.calendarDay} (${phase}${weekend ? ", weekend" : ""}, Vienna).\n` +
    `The day he is living is ${now.day}.` +
    (now.day !== now.calendarDay
      ? " Careful: after midnight this is still the previous day's life — a reflection or a habit " +
        `logged now belongs to ${now.day}, not to the calendar date.`
      : "") +
    `\nWhat that means: ${meaning[phase]}`
  );
}
