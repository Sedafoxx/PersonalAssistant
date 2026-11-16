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
  /** Consecutive days ending today or yesterday — the same rule the reflection streak uses. */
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
}

/** Shift a YYYY-MM-DD string by whole days, in UTC, so the arithmetic is not timezone luck. */
export function shiftDay(day: string, delta: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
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
  today = logicalDay()
): StreakView {
  const need = Math.max(1, target ?? 1);
  const keys = new Set(countingKeys(rows, period, need));
  const current = periodKey(today, period);
  const stage = rows.reduce(
    (n, r) => (r.day && periodKey(r.day, period) === current ? n + (r.amount ?? 1) : n),
    0
  );

  /** Consecutive counting periods starting at `start` and walking back. */
  const runFrom = (start: string): number => {
    let count = 0;
    let cursor = start;
    while (keys.has(cursor)) {
      count += 1;
      cursor = prevKey(cursor, period);
    }
    return count;
  };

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
  today = logicalDay()
): number {
  const set = new Set(keys);
  if (set.size === 0) return 0;
  let cursor = periodKey(today, period);
  if (!set.has(cursor)) {
    cursor = prevKey(cursor, period);
    if (!set.has(cursor)) return 0;
  }
  let streak = 0;
  while (set.has(cursor)) {
    streak += 1;
    cursor = prevKey(cursor, period);
  }
  return streak;
}

/**
 * Whether the period containing `today` already counts — the weekly analogue of "kept today". A weekly
 * streak kept on Monday is kept for the whole week; a daily one only for its own day.
 */
export function keptInPeriod(s: HabitSummary, today = logicalDay()): boolean {
  if (!s.lastDay) return false;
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
  const { error } = await db.from("goal_evidence").insert({
    goal_id: input.goalId,
    day,
    source: input.source,
    source_ref: input.sourceRef,
    amount,
  });

  if (error) {
    // 23505 = unique violation: this exact event is already recorded. Not an error — but the SECOND
    // statement about it is usually the better one ("twenty pages", not "a few"), so the amount (and
    // the day) is corrected rather than ignored. A correction can push a day over its target, which
    // is why the progress is re-synced here too.
    if (error.code === "23505" || /duplicate key/i.test(error.message)) {
      await db
        .from("goal_evidence")
        .update({ amount, day })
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
    db.from("goal_evidence").select("goal_id,day,source,amount").in("goal_id", goalIds).limit(5000),
    db.from("goals").select("id,habit_target,habit_period").in("id", goalIds),
  ]);
  if (evidence.error) return out;
  const meta = new Map<string, { target: number | null; period: HabitPeriod }>(
    ((targetRows.data ?? []) as {
      id: string;
      habit_target: number | null;
      habit_period: string | null;
    }[]).map((g) => [
      g.id,
      { target: g.habit_target ?? null, period: parseHabitPeriod(g.habit_period) },
    ])
  );

  const rows = new Map<string, { day: string; amount: number }[]>();
  const sources = new Map<string, Record<string, number>>();
  for (const row of (evidence.data ?? []) as {
    goal_id: string;
    day: string;
    source: string;
    amount: number;
  }[]) {
    const list = rows.get(row.goal_id) ?? [];
    list.push({ day: row.day, amount: row.amount ?? 1 });
    rows.set(row.goal_id, list);
    const bySource = sources.get(row.goal_id) ?? {};
    bySource[row.source] = (bySource[row.source] ?? 0) + 1;
    sources.set(row.goal_id, bySource);
  }

  for (const id of goalIds) {
    const { target, period } = meta.get(id) ?? { target: null, period: "day" as HabitPeriod };
    const empty: HabitSummary = {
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
      streak: streakFromKeys(keys, period, today),
      last7: windowDays(7),
      last30: windowDays(30),
      total: keys.length,
      lastDay,
      lastAmount,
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
export function habitLine(s: HabitSummary): string {
  const unit = s.period === "week" ? "week" : "day";
  const target = s.target
    ? ` · target ${s.target}/${unit}${s.lastAmount > 0 ? ` (last ${s.lastAmount})` : ""}`
    : "";
  if (s.total === 0) return `no evidence yet${target}`;
  const streak = s.streak > 0 ? `${s.streak}-${unit} streak` : "streak broken";
  return `${streak} · ${s.last30}/30 days · ${s.total} ${unit}s${target}`;
}
