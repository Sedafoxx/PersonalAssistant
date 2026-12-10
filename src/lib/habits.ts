import { createServiceClient } from "./supabase";
import { logicalDay } from "./dates";
import { kindHasStreak, parseHabitPeriod, type HabitPeriod } from "./goal-kind";

// HABITS: a goal you do repeatedly, where the number that matters is a STREAK, not a
// milestone tree. Backed by an evidence LEDGER rather than a counter.
//
// WHY A LEDGER (measured 2026-09-22): the old design added 1 to `goals.progress` when a
// journal entry advanced a goal and stored NO link to the entry, so nothing could be
// re-derived, audited, or undone — and any habit whose evidence lived in another table (the
// evening reflection, which is written to `daily_reflections`) could never move at all while
// the habit was clearly being kept. He asked for one thing: "every source should be tracked".
// So every event that proves the habit happened becomes a row, and the streak is COMPUTED
// from those rows. A number can drift from reality; a set of events cannot.
//
// THE SOURCES, in his sense — all of them count:
//   task        a done todo linked to the goal (items.goal_id)
//   journal     a journal entry the journal AI attributed to the goal
//   reflection  the evening reflection completed for that day
//   checklist   the reflection's checklist item that proves this habit was done
//               (goals.habit_checklist — e.g. "move" for morning sport, so a day without a
//                workout task still counts if he ticked "Moved my body")
//   checkin     the morning check-in
//   manual      a tap in the UI ("I did it")
// A habit declares which of them prove it (`goals.habit_sources` plus `habit_checklist`) — the
// reflection habit is proven by `reflection`, a workout habit by `task` and/or `move`, and any
// combination can be true at once. What the union guarantees is that the SAME day confirmed by
// two sources counts once.
//
// ONE THING PER DAY CANNOT BE COUNTED (migration 0036, his gap list of 2026-09-22): "Streak kennt
// nur ja/nein, kein Zähler (eine Seite vs. 20 Seiten)". So an event also carries an `amount`, and a
// goal may carry a `habit_target` — the daily amount that makes a day count. A streak still counts
// DAYS; the amount only decides whether the day was done, and it is reported back so twenty pages
// look like twenty pages rather than like one.
//
// NOTE ON IMPORTS: this module deliberately uses `logicalDay` from dates.ts, not from
// day.ts. day.ts imports db.ts, which will import this module to record task evidence — going
// through day.ts here would close an import cycle for no reason.

export type EvidenceSource =
  | "task"
  | "journal"
  | "reflection"
  | "checklist"
  | "checkin"
  | "manual";

export const EVIDENCE_SOURCES: EvidenceSource[] = [
  "task",
  "journal",
  "reflection",
  "checklist",
  "checkin",
  "manual",
];

export interface HabitSummary {
  goalId: string;
  /** Consecutive days ending today or yesterday — the same rule the reflection streak uses. Rest days are skipped. */
  streak: number;
  /** Distinct COUNTING days in the last 7 / 30 days, and in total. */
  last7: number;
  last30: number;
  total: number;
  lastDay: string | null;
  /** How many evidence rows came from each source — so the streak can be explained. */
  bySource: Record<string, number>;
  /** The amount that makes a PERIOD count (per day or per week). null = any amount. */
  target: number | null;
  /** Whether the streak counts days or weeks — his "mindestens einmal die Woche" (2026-10-07). */
  period: HabitPeriod;
  /** What was recorded on `lastDay`, added up — "one page" vs "twenty". */
  lastAmount: number;
  /**
   * WHAT HE DID ON THE LAST DAYS, newest first (2026-12-05): the dated answer to "was haben wir am Chest-Tag
   * gemacht?". Before this the ledger knew only that a day counted, so the details of a workout had nowhere to live.
   */
  recentNotes?: { day: string; note: string }[];
  /**
   * How many days inside the CURRENT period already count (2026-12-05).
   *
   * A weekly rhythm is not answered by a streak number: his sentence was "ich muss noch 2 mal ins gym die woche", and
   * for that the honest number is "1 of 3 done this week". Without it, "dir fehlen noch 2 diese Woche" (which she said
   * on 29.11.) could only be a guess.
   */
  periodDone?: number;
  /**
   * The weekdays this habit RESTS on (0 = Sunday … 6 = Saturday), 2026-12-06.
   *
   * His report: "Handy in Jacke … wird erst als Wochenstreak gezählt, wenn ich alle 5 von 5 mache, aber eigentlich ist
   * es eine Tagesstreak, die einfach am Samstag und Sonntag pausiert." A rest day is never a miss and never required;
   * it is skipped when walking the streak. Empty = every day counts, which is every habit that existed before.
   */
  restDays?: number[];
  /** Active (non-rest) days in the CURRENT week — the honest denominator for "3 von 5". */
  weekActiveDays?: number;
  /** Days of the CURRENT (Mon–Sun) week that carry evidence — the numerator for "3 von 5", whatever the period. */
  weekDone?: number;
  /** Whether TODAY is a rest day, so the screen can say "frei" instead of "offen". */
  restToday?: boolean;
}

/** Shift a YYYY-MM-DD string by whole days, in UTC, so the arithmetic is not timezone luck. */
export function shiftDay(day: string, delta: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

/** 0 = Sunday … 6 = Saturday, read in UTC so the weekday never depends on the process timezone. */
export function weekdayOf(day: string): number {
  return new Date(`${day}T00:00:00Z`).getUTCDay();
}

/** Is this a day the habit rests on? No rest days = nothing rests. */
export function isRestDay(day: string, restDays?: number[] | null): boolean {
  return !!restDays && restDays.length > 0 && restDays.includes(weekdayOf(day));
}

/**
 * The most recent day at or before `today` that is NOT a rest day.
 *
 * This is the day a streak is judged against: on a Sunday evening a Mon–Fri habit has not been missed, it is
 * resting, so "kept" still means "kept on Friday". Bounded to two weeks so a pathological rest list (all seven
 * days) cannot spin.
 */
export function latestActiveDay(today: string, restDays?: number[] | null): string {
  let cursor = today;
  for (let i = 0; i < 14 && isRestDay(cursor, restDays); i += 1) cursor = shiftDay(cursor, -1);
  return cursor;
}

/** How many days of the week containing `day` are active (Mon–Sun, Monday-aligned like weekIndex). */
export function activeDaysInWeek(day: string, restDays?: number[] | null): number {
  const monday = shiftDay(day, -((weekdayOf(day) + 6) % 7));
  let count = 0;
  for (let i = 0; i < 7; i += 1) if (!isRestDay(shiftDay(monday, i), restDays)) count += 1;
  return count;
}

/**
 * A Monday-aligned week index (integer): the same week → the same number, +1 per week. Derived from the
 * date, so it needs no calendar table and no locale — 1970-01-01 was a Thursday, hence the +3 shift.
 */
export function weekIndex(day: string): number {
  const days = Math.floor(Date.parse(`${day}T00:00:00Z`) / 86400000);
  return Math.floor((days + 3) / 7);
}

/** The period key a day belongs to: the day itself, its week index, or its month ("2026-11"). */
function periodKey(day: string, period: HabitPeriod): string {
  if (period === "week") return String(weekIndex(day));
  if (period === "month") return day.slice(0, 7);
  return day;
}

/** Step one period back, for walking a streak. */
function prevKey(key: string, period: HabitPeriod): string {
  if (period === "week") return String(Number(key) - 1);
  if (period === "month") {
    const [year, month] = key.split("-").map(Number);
    return month === 1 ? `${year - 1}-12` : `${year}-${String(month - 1).padStart(2, "0")}`;
  }
  return shiftDay(key, -1);
}

/** How a streak looks in the flame grid (2026-11-16, his ask) — and the answer to "was ist frozen?".
 *
 *  His words: "when eine streak bei duolingo frozen ist, dann heißt das dass ich 1x geskippt hab … ich krieg eine
 *  2. chance. grau heißt ich habs für heute noch nicht erledigt." So there are FOUR states, not three:
 *
 *    done   — this period counts (a flame, full)
 *    open   — this period is not done yet, but the last one was: the streak is alive and waiting for him (grey)
 *    frozen — this period AND the last one are missed, the one before counts: the freeze rescued exactly ONE skip,
 *             so the streak is still standing and one more miss ends it (blue flame)
 *    dead   — two missed periods in a row: the streak is gone (grey, 0)
 *
 *  And the NUMBER under the flame is a fraction of whole periods plus the period in progress: his example was
 *  "6 1/3" — six weeks done and one of three days into the seventh. */
export type StreakState = "done" | "open" | "frozen" | "dead";

export interface StreakView {
  state: StreakState;
  /** Whole periods in the streak (the current one included when it counts). */
  periods: number;
  /** How much of the CURRENT period is done (summed amounts of its evidence). */
  stage: number;
  /** How much makes one period count. Never 0. */
  target: number;
  /** "6 1/3" — what the tile shows. */
  label: string;
}

export function streakView(
  rows: { day: string; amount?: number | null }[],
  period: HabitPeriod,
  target: number | null,
  today = logicalDay(),
  restDays: number[] = []
): StreakView {
  const need = Math.max(1, target ?? 1);
  const keys = new Set(countingKeys(rows, period, need));
  // On a rest day the "current period" for a daily habit is the last ACTIVE day (2026-12-06) — otherwise the flame
  // would read "open" (or dead) every Saturday for a habit that simply has the weekend off.
  const current =
    period === "day" && restDays.length > 0 ? latestActiveDay(today, restDays) : periodKey(today, period);
  const stage = rows.reduce(
    (n, r) => (r.day && periodKey(r.day, period) === current ? n + (r.amount ?? 1) : n),
    0
  );

  /** Consecutive counting periods starting at `start` and walking back — ONE frozen period bridged. */
  const runFrom = (start: string): number =>
    runWithOneGap((key) => keys.has(key), start, (key) => prevKey(key, period));

  /** The fraction is only shown while it says something: not when the period is done, not when it is empty. */
  const number = (periods: number, showFraction: boolean): string =>
    showFraction && stage > 0 && stage < need ? `${periods} ${stage}/${need}` : `${periods}`;

  if (keys.has(current)) {
    const periods = runFrom(current);
    return { state: "done", periods, stage, target: need, label: number(periods, false) };
  }
  const previous = prevKey(current, period);
  if (keys.has(previous)) {
    const periods = runFrom(previous);
    return { state: "open", periods, stage, target: need, label: number(periods, true) };
  }
  const rescued = prevKey(previous, period);
  if (keys.has(rescued)) {
    const periods = runFrom(rescued);
    return { state: "frozen", periods, stage, target: need, label: number(periods, true) };
  }
  return {
    state: "dead",
    periods: 0,
    stage,
    target: need,
    label: stage > 0 ? `${stage}/${need}` : "0",
  };
}

/**
 * HOW MANY PERIODS A RUN IS WORTH — counting straight back from `start`, bridging EXACTLY ONE missing period.
 *
 * THE BUG THIS FIXES (his report, 2026-11-28): "when a streak is frozen, the counter is not reset to 0 but just
 * kept at the same number as before."
 *
 * It WAS kept while the freeze showed — and then collapsed the moment he did the period the freeze was giving him
 * a second chance for: six periods, one missed period (the freeze), then today counted as **1**, because the walk
 * stopped at the gap. A freeze buys ONE missed period; it cannot also buy the six before it.
 *
 * So one gap is stepped over and the next one ends the run. Two misses in a row is still exactly what "dead"
 * means — that verdict is made before this is ever called.
 */
function runWithOneGap(
  has: (key: string) => boolean,
  start: string,
  before: (key: string) => string
): number {
  let count = 0;
  let cursor = start;
  let bridged = false;
  for (;;) {
    if (has(cursor)) {
      count += 1;
      cursor = before(cursor);
      continue;
    }
    if (bridged) break;
    const behind = before(cursor);
    // A `before` that does not move would spin here for ever; refuse rather than hang a request.
    if (behind === cursor || !has(behind)) break;
    bridged = true;
    cursor = behind;
  }
  return count;
}

/**
 * The streak rule, pure and testable: consecutive days ending today OR yesterday.
 *
 * Yesterday counts because a habit you did last night has not been broken yet — you cannot
 * lose a streak at midnight for a habit whose day is still in progress. Two days of silence
 * breaks it. (Identical to getReflectionStreak, deliberately: two streaks for the same idea
 * would eventually disagree.)
 */
export function streakFrom(days: Iterable<string>, today = logicalDay()): number {
  const set = new Set(days);
  if (set.size === 0) return 0;
  let cursor = today;
  if (!set.has(cursor)) {
    cursor = shiftDay(today, -1);
    if (!set.has(cursor)) return 0;
  }
  let streak = 0;
  while (set.has(cursor)) {
    streak += 1;
    cursor = shiftDay(cursor, -1);
  }
  return streak;
}

/** Days in the half-open window [today - (window-1), today]. */
export function daysInWindow(days: Iterable<string>, window: number, today = logicalDay()): number {
  const oldest = shiftDay(today, -(window - 1));
  let count = 0;
  for (const d of new Set(days)) if (d >= oldest && d <= today) count += 1;
  return count;
}

/**
 * Which days a streak is allowed to SEE: those whose amounts added up to the target.
 *
 * This is the rule the streak reads, and it is pure so it can be argued with in a test. With no
 * target (or one of 1, which every existing event satisfies) it returns exactly the days that have
 * evidence — the behaviour the ledger had before amounts existed.
 */
export function countingKeys(
  rows: { day: string; amount?: number | null }[],
  period: HabitPeriod,
  target: number | null
): string[] {
  const totals = new Map<string, number>();
  for (const r of rows) {
    if (!r.day) continue;
    const key = periodKey(r.day, period);
    totals.set(key, (totals.get(key) ?? 0) + (r.amount ?? 1));
  }
  const needed = target !== null && target > 0 ? target : 0;
  const out: string[] = [];
  for (const [key, total] of totals) {
    // `needed === 0` means "any evidence counts"; a row always contributes at least 1.
    if (needed === 0 || total >= needed) out.push(key);
  }
  // Week keys are numeric strings, so they must sort numerically ("10" must precede "9").
  return out.sort((a, b) =>
    period === "week" ? Number(b) - Number(a) : a < b ? 1 : a > b ? -1 : 0
  );
}

/** The day-based rule, kept as its own name because callers and tests read it that way. */
export function countingDays(
  rows: { day: string; amount?: number | null }[],
  target: number | null
): string[] {
  return countingKeys(rows, "day", target);
}

/**
 * The streak rule for ANY period: consecutive counting PERIODS ending today or the previous one.
 * For `day` this is the same walk as streakFrom; for `week` it walks whole weeks, so a goal kept once
 * in each of three consecutive weeks is a 3-week streak regardless of WHICH day in each week it was.
 */
export function streakFromKeys(
  keys: Iterable<string>,
  period: HabitPeriod,
  today = logicalDay(),
  restDays: number[] = []
): number {
  const set = new Set(keys);
  if (set.size === 0) return 0;

  // REST DAYS (2026-12-06). "Handy in Jacke" is a daily habit with a free weekend: judged on a Sunday it is not
  // broken, it is resting. So a daily streak starts at the last ACTIVE day and STEPS OVER its rest days instead of
  // stopping at them — a Saturday is neither a count nor a miss. Weekly/monthly goals have no rest concept (their
  // period already contains the weekend, and a target is what defines success there).
  const daily = period === "day" && restDays.length > 0;
  const stepBack = (day: string): string => {
    let c = shiftDay(day, -1);
    for (let i = 0; i < 14 && isRestDay(c, restDays); i += 1) c = shiftDay(c, -1);
    return c;
  };

  let cursor = daily ? latestActiveDay(today, restDays) : periodKey(today, period);
  if (!set.has(cursor)) {
    cursor = daily ? stepBack(cursor) : prevKey(cursor, period);
    // Two misses in a row = dead, and this early return is where that is decided.
    if (!set.has(cursor)) return 0;
  }
  // …and one miss INSIDE the run is bridged, so the number the chat reports and the number under the flame are
  // the same number (see runWithOneGap — this used to stop at the first gap and report "1" after a freeze).
  return runWithOneGap((key) => set.has(key), cursor, (key) =>
    daily ? stepBack(key) : prevKey(key, period)
  );
}

/**
 * Whether the period containing `today` already counts — the weekly analogue of "kept today". A weekly
 * streak kept on Monday is kept for the whole week; a daily one only for its own day.
 */
export function keptInPeriod(s: HabitSummary, today = logicalDay()): boolean {
  if (!s.lastDay) return false;
  // A rest day cannot be "kept" and must not read as missed: on Sunday a Mon–Fri habit is kept as of Friday.
  if (s.period === "day" && s.restDays?.length) return s.lastDay === latestActiveDay(today, s.restDays);
  return periodKey(s.lastDay, s.period) === periodKey(today, s.period);
}

export interface RecordEvidenceInput {
  goalId: string;
  source: EvidenceSource;
  /** The row that proves it. Required: an unattributable event cannot be audited or undone. */
  sourceRef: string;
  /** Defaults to today (logicalDay — 1am belongs to the day you were still living). */
  day?: string;
  /** How much of it: 1 page, 20 pages, 1 workout. Defaults to 1. */
  amount?: number;
  /**
   * WHAT happened that day, in his words (2026-12-05).
   *
   * The ledger could only ever say THAT a day counted. So "was hab ich am Chest-Tag gemacht, wir haben fix min 4
   * Übungen gemacht" was unanswerable — the details went into free-text memory facts, which never line up with a
   * date — and "die vierte Übung fehlt bei mir" was the honest result of a store that had no room for them. Details
   * belong next to the day they happened.
   */
  note?: string | null;
}

/**
 * Record that a habit happened. Idempotent by construction: the unique index on
 * (goal_id, source, source_ref) means a retried write, a re-run backfill or a double-tick all
 * collapse into the same evidence row. Returns true when this call was the one that added it.
 *
 * Best-effort on the progress sync: the evidence is the truth, the number is a convenience,
 * so a failed sync leaves a correct streak and a stale progress — never the reverse.
 */
export async function recordEvidence(input: RecordEvidenceInput): Promise<boolean> {
  const db = createServiceClient();
  const day = input.day ?? logicalDay();
  const amount =
    typeof input.amount === "number" && Number.isFinite(input.amount) && input.amount > 0
      ? input.amount
      : 1;
  const note = input.note?.trim() ? input.note.trim().slice(0, 400) : null;
  const { error } = await db.from("goal_evidence").insert({
    goal_id: input.goalId,
    day,
    source: input.source,
    source_ref: input.sourceRef,
    amount,
    note,
  });

  if (error) {
    // 23505 = unique violation: this exact event is already recorded. Not an error — but the SECOND
    // statement about it is usually the better one ("twenty pages", not "a few"), so the amount (and
    // the day) is corrected rather than ignored. A correction can push a day over its target, which
    // is why the progress is re-synced here too.
    if (error.code === "23505" || /duplicate key/i.test(error.message)) {
      await db
        .from("goal_evidence")
        // The second statement about a day is usually the richer one — the amount AND what was actually done.
        .update({ amount, day, ...(note ? { note } : {}) })
        .eq("goal_id", input.goalId)
        .eq("source", input.source)
        .eq("source_ref", input.sourceRef);
      await syncHabitProgress(input.goalId).catch(() => undefined);
      return false;
    }
    throw new Error(`could not record evidence: ${error.message}`);
  }

  await syncHabitProgress(input.goalId).catch(() => undefined);
  return true;
}

/**
 * Undo an evidence event — for a mis-tick. A habit is not done because it was once recorded:
 * if the task is un-ticked, the day it proved has to go with it, or the streak would remember
 * something that did not happen. Returns true when a row was actually removed.
 */
export async function removeEvidence(input: {
  goalId: string;
  source: EvidenceSource;
  sourceRef: string;
}): Promise<boolean> {
  const db = createServiceClient();
  const { data, error } = await db
    .from("goal_evidence")
    .delete()
    .eq("goal_id", input.goalId)
    .eq("source", input.source)
    .eq("source_ref", input.sourceRef)
    .select("id");
  if (error) return false;
  if ((data ?? []).length === 0) return false;
  await syncHabitProgress(input.goalId).catch(() => undefined);
  return true;
}

/**
 * A habit's `progress` is DERIVED — the number of COUNTING days — exactly like a milestone-backed
 * goal's progress is derived from its milestones. Counting it instead is how the old design ended up
 * with a counter that could not move.
 *
 * A `both` goal (his "Punkt 2") keeps BOTH numbers: its `progress` belongs to the milestone TREE, and
 * its streak is this count, which is READ and never written here. Writing it would make the tree number
 * and the streak fight over one column — the exact class of drift the ledger exists to prevent — so
 * only a plain `habit` owns `progress`. In every case the number of counting days is returned.
 */
export async function syncHabitProgress(goalId: string): Promise<number | null> {
  const db = createServiceClient();
  const { data: goal } = await db
    .from("goals")
    .select("kind,habit_target,habit_period")
    .eq("id", goalId)
    .maybeSingle();
  const g = goal as {
    kind?: string;
    habit_target?: number | null;
    habit_period?: string | null;
  } | null;
  if (!kindHasStreak(g?.kind)) return null;

  const { data, error } = await db.from("goal_evidence").select("day,amount").eq("goal_id", goalId);
  if (error) throw new Error(error.message);
  const keys = countingKeys(
    (data ?? []) as { day: string; amount: number }[],
    parseHabitPeriod(g?.habit_period),
    g?.habit_target ?? null
  );

  if (g?.kind === "habit") {
    const { error: upErr } = await db
      .from("goals")
      .update({ progress: keys.length, updated_at: new Date().toISOString() })
      .eq("id", goalId);
    if (upErr) throw new Error(upErr.message);
  }
  return keys.length;
}

/**
 * Any evidence for this goal on this day, whatever wrote it — "has he already done it today?".
 *
 * Why the SOURCE does not matter: the two doors (a tap on the flame, and a sentence in the chat) were writing
 * different `source_ref`s for the same day, so a day could be recorded twice. This is the question both of them
 * should ask, and the one log_streak_day now asks before it writes (2026-11-28).
 */
export async function evidenceForDay(
  goalId: string,
  day: string
): Promise<{ id: string; source: string; amount: number }[]> {
  const db = createServiceClient();
  const { data, error } = await db
    .from("goal_evidence")
    .select("id,source,amount")
    .eq("goal_id", goalId)
    .eq("day", day);
  if (error) return [];
  return (data ?? []) as { id: string; source: string; amount: number }[];
}

/** Every COUNTING day for one goal, newest first. */
export async function getHabitDays(goalId: string): Promise<string[]> {
  const db = createServiceClient();
  const { data: goal } = await db
    .from("goals")
    .select("habit_target,habit_period")
    .eq("id", goalId)
    .maybeSingle();
  const g = goal as { habit_target?: number | null; habit_period?: string | null } | null;
  const period = parseHabitPeriod(g?.habit_period);
  const { data, error } = await db.from("goal_evidence").select("day,amount").eq("goal_id", goalId);
  if (error) return [];
  const rows = (data ?? []) as { day: string; amount: number }[];
  if (period === "day") return countingDays(rows, g?.habit_target ?? null);
  // Weekly: the DAYS that fall inside a counting week. The streak is shown in weeks, but a calendar or
  // a marker still needs the underlying days.
  const counting = new Set(countingKeys(rows, period, g?.habit_target ?? null));
  return [...new Set(rows.filter((r) => counting.has(periodKey(r.day, period))).map((r) => r.day))]
    .sort()
    .reverse();
}

async function summariesFor(goalIds: string[], today: string): Promise<Map<string, HabitSummary>> {
  const out = new Map<string, HabitSummary>();
  if (goalIds.length === 0) return out;
  const db = createServiceClient();
  const [evidence, targetRows] = await Promise.all([
    db.from("goal_evidence").select("goal_id,day,source,amount,note").in("goal_id", goalIds).limit(5000),
    db.from("goals").select("id,habit_target,habit_period,habit_rest_days").in("id", goalIds),
  ]);
  if (evidence.error) return out;
  const meta = new Map<string, { target: number | null; period: HabitPeriod; restDays: number[] }>(
    ((targetRows.data ?? []) as {
      id: string;
      habit_target: number | null;
      habit_period: string | null;
      habit_rest_days: number[] | null;
    }[]).map((g) => [
      g.id,
      {
        target: g.habit_target ?? null,
        period: parseHabitPeriod(g.habit_period),
        restDays: (g.habit_rest_days ?? []).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6),
      },
    ])
  );

  const rows = new Map<string, { day: string; amount: number }[]>();
  const sources = new Map<string, Record<string, number>>();
  // What he SAID he did, per day (2026-12-05) — the dated counterpart of a note.
  const notes = new Map<string, { day: string; note: string }[]>();
  for (const row of (evidence.data ?? []) as {
    goal_id: string;
    day: string;
    source: string;
    amount: number;
    note: string | null;
  }[]) {
    const list = rows.get(row.goal_id) ?? [];
    list.push({ day: row.day, amount: row.amount ?? 1 });
    rows.set(row.goal_id, list);
    const bySource = sources.get(row.goal_id) ?? {};
    bySource[row.source] = (bySource[row.source] ?? 0) + 1;
    sources.set(row.goal_id, bySource);
    if (row.note) {
      const notesFor = notes.get(row.goal_id) ?? [];
      notesFor.push({ day: row.day, note: row.note });
      notes.set(row.goal_id, notesFor);
    }
  }

  for (const id of goalIds) {
    const { target, period, restDays } = meta.get(id) ?? {
      target: null,
      period: "day" as HabitPeriod,
      restDays: [] as number[],
    };
    // Days inside the CURRENT period — computed BEFORE the early return below, because that early return is exactly
    // the case this number exists for: a weekly goal with 2 of 3 done has NO counting key yet (the week is not
    // earned), and "0 of 3" would be a lie (2026-12-05, caught by habit-note-test).
    const currentKey = periodKey(today, period);
    const periodDone = new Set(
      (rows.get(id) ?? []).filter((r) => periodKey(r.day, period) === currentKey).map((r) => r.day)
    ).size;
    const weekKey = periodKey(today, "week");
    const weekDone = new Set(
      (rows.get(id) ?? []).filter((r) => periodKey(r.day, "week") === weekKey).map((r) => r.day)
    ).size;
    const empty: HabitSummary = {
      periodDone,
      weekDone,
      restDays,
      weekActiveDays: activeDaysInWeek(today, restDays),
      restToday: isRestDay(today, restDays),
      goalId: id,
      streak: 0,
      last7: 0,
      last30: 0,
      total: 0,
      lastDay: null,
      bySource: sources.get(id) ?? {},
      target,
      period,
      lastAmount: 0,
    };
    const own = rows.get(id);
    const keys = own ? countingKeys(own, period, target) : [];
    if (keys.length === 0) {
      out.set(id, empty);
      continue;
    }
    const keySet = new Set(keys);
    // lastDay is always a real DAY (the UI and the calendar need one): the most recent day that sits
    // inside a counting period — a counting week for a weekly streak, the day itself otherwise.
    const lastDay =
      (own ?? [])
        .filter((r) => keySet.has(periodKey(r.day, period)))
        .map((r) => r.day)
        .sort()
        .at(-1) ?? null;
    const lastRows = (own ?? []).filter((r) => r.day === lastDay);
    const lastTotal = lastRows.reduce((sum, r) => sum + (r.amount ?? 1), 0);
    // Reported ONLY when it says something a count would not: "twenty pages" is information, "three
    // confirmations" is not. The sum is right for the target test (two readings of two pages ARE
    // four), but as a label it would read as an amount — and three binary events on one day would
    // then be shown as "last: 3", which looks like three pages. Found live on 2026-09-24, on the
    // reading streak. So the amount is shown when it exceeds the number of rows behind it.
    const lastAmount = lastTotal > lastRows.length ? lastTotal : 0;
    // last7/last30 stay DAYS (how many days in the window were part of a counting period): honest and
    // comparable across periods, even when the streak itself counts weeks.
    const windowDays = (window: number): number => {
      const oldest = shiftDay(today, -(window - 1));
      const set = new Set<string>();
      for (const r of own ?? []) {
        if (r.day >= oldest && r.day <= today && keySet.has(periodKey(r.day, period))) set.add(r.day);
      }
      return set.size;
    };
    out.set(id, {
      ...empty,
      streak: streakFromKeys(keys, period, today, restDays),
      last7: windowDays(7),
      last30: windowDays(30),
      total: keys.length,
      lastDay,
      lastAmount,
      // Newest first, ONE note per day (a day can carry several evidence rows), at most four — this rides in the
      // prompt, so it has to stay short enough to be worth its characters.
      recentNotes: (() => {
        const seen = new Set<string>();
        const picked: { day: string; note: string }[] = [];
        for (const n of [...(notes.get(id) ?? [])].sort((a, b) => b.day.localeCompare(a.day))) {
          if (seen.has(n.day)) continue;
          seen.add(n.day);
          picked.push(n);
          if (picked.length === 4) break;
        }
        return picked;
      })(),
    });
  }
  return out;
}

/** Habit summary for one goal (empty summary when it has no evidence yet). */
export async function getHabitSummary(
  goalId: string,
  today = logicalDay()
): Promise<HabitSummary> {
  const all = await summariesFor([goalId], today);
  return (
    all.get(goalId) ?? {
      goalId,
      streak: 0,
      last7: 0,
      last30: 0,
      total: 0,
      lastDay: null,
      bySource: {},
      target: null,
      period: "day" as HabitPeriod,
      lastAmount: 0,
    }
  );
}

/** Habit summaries for several goals in ONE query — used by the stats route and the prompt. */
export async function getHabitSummaries(
  goalIds: string[],
  today = logicalDay()
): Promise<Map<string, HabitSummary>> {
  return summariesFor(goalIds, today);
}

/** "🔥 5-day streak · 12 of the last 30 days" — the one line a habit needs. Never advice. */
const WEEKDAY_DE = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];

export function habitLine(s: HabitSummary): string {
  const unit = s.period === "week" ? "week" : "day";
  // "2 mal ins Gym diese Woche" IS A QUESTION ABOUT THIS WEEK (2026-12-05), not about the streak. When the goal has a
  // weekly rhythm with a number, that number is what he needs to see and to be able to ask about.
  //
  // A DAILY habit with REST DAYS asks the same question with a different denominator (2026-12-06, "Handy in Jacke"):
  // "3 von 5" means three of the five weekdays, not three days of a weekly target. Both are "this week, how far am I".
  const weekProgress =
    s.period === "week" && s.target
      ? ` · diese Woche ${Math.min(s.periodDone ?? 0, s.target)}/${s.target}`
      : s.restDays?.length && s.period === "day"
        ? ` · diese Woche ${s.weekDone ?? 0}/${s.weekActiveDays ?? 7}`
        : "";
  const rest = s.restDays?.length ? ` · frei ${s.restDays.map((d) => WEEKDAY_DE[d]).join("+")}` : "";
  const target =
    s.target && !weekProgress
      ? ` · target ${s.target}/${unit}${s.lastAmount > 0 ? ` (last ${s.lastAmount})` : ""}`
      : "";
  if (s.total === 0) return `no evidence yet${weekProgress}${target}${rest}`;
  const streak = s.streak > 0 ? `${s.streak}-${unit} streak` : "streak broken";
  return `${streak} · ${s.last30}/30 days · ${s.total} ${unit}s${weekProgress}${target}${rest}`;
}
