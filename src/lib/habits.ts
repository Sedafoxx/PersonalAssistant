import { createServiceClient } from "./supabase";
import { logicalDay } from "./dates";
import { kindHasStreak } from "./goal-kind";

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
  /** The daily amount that makes a day count. null = any amount (the old binary rule). */
  target: number | null;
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
export function countingDays(
  rows: { day: string; amount?: number | null }[],
  target: number | null
): string[] {
  const totals = new Map<string, number>();
  for (const r of rows) {
    if (!r.day) continue;
    totals.set(r.day, (totals.get(r.day) ?? 0) + (r.amount ?? 1));
  }
  const needed = target !== null && target > 0 ? target : 0;
  const out: string[] = [];
  for (const [day, total] of totals) {
    // `needed === 0` means "any evidence counts"; a row always contributes at least 1.
    if (needed === 0 || total >= needed) out.push(day);
  }
  return out.sort().reverse();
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
    .select("kind,habit_target")
    .eq("id", goalId)
    .maybeSingle();
  const g = goal as { kind?: string; habit_target?: number | null } | null;
  if (!kindHasStreak(g?.kind)) return null;

  const { data, error } = await db.from("goal_evidence").select("day,amount").eq("goal_id", goalId);
  if (error) throw new Error(error.message);
  const days = countingDays((data ?? []) as { day: string; amount: number }[], g?.habit_target ?? null);

  if (g?.kind === "habit") {
    const { error: upErr } = await db
      .from("goals")
      .update({ progress: days.length, updated_at: new Date().toISOString() })
      .eq("id", goalId);
    if (upErr) throw new Error(upErr.message);
  }
  return days.length;
}

/** Every COUNTING day for one goal, newest first. */
export async function getHabitDays(goalId: string): Promise<string[]> {
  const db = createServiceClient();
  const { data: goal } = await db
    .from("goals")
    .select("habit_target")
    .eq("id", goalId)
    .maybeSingle();
  const target = (goal as { habit_target?: number | null } | null)?.habit_target ?? null;
  const { data, error } = await db.from("goal_evidence").select("day,amount").eq("goal_id", goalId);
  if (error) return [];
  return countingDays((data ?? []) as { day: string; amount: number }[], target);
}

async function summariesFor(goalIds: string[], today: string): Promise<Map<string, HabitSummary>> {
  const out = new Map<string, HabitSummary>();
  if (goalIds.length === 0) return out;
  const db = createServiceClient();
  const [evidence, targetRows] = await Promise.all([
    db.from("goal_evidence").select("goal_id,day,source,amount").in("goal_id", goalIds).limit(5000),
    db.from("goals").select("id,habit_target").in("id", goalIds),
  ]);
  if (evidence.error) return out;
  const targets = new Map<string, number | null>(
    ((targetRows.data ?? []) as { id: string; habit_target: number | null }[]).map((g) => [
      g.id,
      g.habit_target ?? null,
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
    const target = targets.get(id) ?? null;
    const empty: HabitSummary = {
      goalId: id,
      streak: 0,
      last7: 0,
      last30: 0,
      total: 0,
      lastDay: null,
      bySource: sources.get(id) ?? {},
      target,
      lastAmount: 0,
    };
    const own = rows.get(id);
    const days = own ? countingDays(own, target) : [];
    if (days.length === 0) {
      out.set(id, empty);
      continue;
    }
    const lastDay = days[0];
    const lastRows = (own ?? []).filter((r) => r.day === lastDay);
    const lastTotal = lastRows.reduce((sum, r) => sum + (r.amount ?? 1), 0);
    // Reported ONLY when it says something a count would not: "twenty pages" is information, "three
    // confirmations" is not. The sum is right for the target test (two readings of two pages ARE
    // four), but as a label it would read as an amount — and three binary events on one day would
    // then be shown as "last: 3", which looks like three pages. Found live on 2026-09-24, on the
    // reading streak. So the amount is shown when it exceeds the number of rows behind it.
    const lastAmount = lastTotal > lastRows.length ? lastTotal : 0;
    out.set(id, {
      ...empty,
      streak: streakFrom(days, today),
      last7: daysInWindow(days, 7, today),
      last30: daysInWindow(days, 30, today),
      total: days.length,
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
  const target = s.target
    ? ` · target ${s.target}/day${s.lastAmount > 0 ? ` (last ${s.lastAmount})` : ""}`
    : "";
  if (s.total === 0) return `no evidence yet${target}`;
  const streak = s.streak > 0 ? `${s.streak}-day streak` : "streak broken";
  return `${streak} · ${s.last30}/30 days · ${s.total} total${target}`;
}
