// THE FLAME GRID — his ask of 2026-11-16:
//
//   "ich will im today tab meine tages, wochen und monatsstreaks als so duolingo flammen sehen in einem raster.
//    also darunter jeweils immer die zahl und die flamme fehlt wenn ich heute/die woche/den monat noch nix gemacht
//    hab, sie ist da wenn ich's erledigt hab und sie ist frozen wenn ich das letzte mal … geskippt hab"
//
// and, on the tap:
//
//   "wenn ich drauf tipp dann hab ich's erledigt und wenn ich nochmal drauftipp dann ist rückgängig" /
//   "bei sowas wie dem jetzigen ziel 3x die woche ins gym gehen will ich dass die flamme langsam größer wird pro
//    mal wo ich drauf drücke (natürlich max 1x am tag dh wenn ich am selben tag drauf drücke mach ich's
//    rückgängig statt auf die nächste stufe)"
//
// So a tile is a PERIOD goal, its flame carries the period's progress, and the number under it is the streak —
// whole periods plus the fraction in progress: his example was "6 1/3".
//
// WHERE A GOAL SITS: its `habit_period` decides (day → Heute, week → Diese Woche, month → Dieser Monat). Only
// goals that actually KEEP a streak (`kindHasStreak`) get a tile: a milestone tree has no flame, and tapping one
// would mean nothing. Those goals are not lost — they live in the goals view, this grid is the streaks.
//
// The state machine (done / open / frozen / dead) and the fractional number live in lib/habits.ts, next to the
// period arithmetic that owns them; this file only groups and sorts.

import { createServiceClient } from "./supabase";
import { logicalDay } from "./dates";
import { kindHasStreak, parseHabitPeriod, type HabitPeriod } from "./goal-kind";
import { streakView, type StreakState } from "./habits";

export type GoalBucket = "today" | "week" | "month";

export interface GoalTile {
  id: string;
  title: string;
  bucket: GoalBucket;
  period: HabitPeriod;
  state: StreakState;
  /** "6 1/3" — the number under the flame. */
  label: string;
  /** Progress inside the current period, for the flame's size. */
  stage: number;
  target: number;
}

export interface GoalOverview {
  today: GoalTile[];
  week: GoalTile[];
  month: GoalTile[];
}

export interface GoalRow {
  id: string;
  title: string | null;
  kind: string | null;
  habit_target: number | null;
  habit_period: string | null;
  /** Optional: fixtures that predate rest days do not carry it, and neither does a goal without any. */
  habit_rest_days?: number[] | null;
  target: number | null;
  status: string | null;
}

export interface EvidenceRow {
  goal_id: string;
  day: string;
  amount: number | null;
}

const bucketOf = (period: HabitPeriod): GoalBucket =>
  period === "month" ? "month" : period === "week" ? "week" : "today";

/** The order a grid wants: what he can still do today first, then what is protected, then what is done. */
const STATE_ORDER: Record<StreakState, number> = { open: 0, frozen: 1, done: 2, dead: 3 };

/** Pure, so the grid's grouping and the four states can be pinned without a database. */
export function buildGoalOverview(goals: GoalRow[], evidence: EvidenceRow[], today: string): GoalOverview {
  const out: GoalOverview = { today: [], week: [], month: [] };

  for (const g of goals) {
    if (g.status !== "active") continue;
    if (!kindHasStreak(g.kind)) continue; // a milestone tree is not a flame
    const title = (g.title ?? "").trim();
    if (!title) continue;

    const period = parseHabitPeriod(g.habit_period);
    // REST DAYS (2026-12-06): a Mon–Fri habit must not light the flame as "missed" on a Sunday — the grid judges it
    // against its last ACTIVE day, exactly like the streak and the Stats card do.
    const restDays = (g.habit_rest_days ?? []).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6);
    const own = evidence
      .filter((e) => e.goal_id === g.id)
      .map((e) => ({ day: e.day, amount: e.amount }));
    const view = streakView(own, period, g.habit_target ?? g.target ?? null, today, restDays);

    out[bucketOf(period)].push({
      id: g.id,
      title,
      bucket: bucketOf(period),
      period,
      state: view.state,
      label: view.label,
      stage: view.stage,
      target: view.target,
    });
  }

  for (const bucket of ["today", "week", "month"] as const) {
    out[bucket].sort((a, b) => STATE_ORDER[a.state] - STATE_ORDER[b.state] || a.title.localeCompare(b.title));
  }
  return out;
}

/**
 * The live grid: two queries, then the pure grouping. Best-effort by contract — a failure returns empty buckets,
 * because a streak grid must never take the Today tab down with it.
 *
 * The evidence is read WITHOUT a date window on purpose: a streak walks back as far as it goes (a 40-day streak
 * needs 40 days of rows), and the ledger is small enough that the honest query is the simple one.
 */
export async function getGoalOverview(today = logicalDay()): Promise<GoalOverview> {
  try {
    const db = createServiceClient();
    const { data: goals } = await db
      .from("goals")
      .select("id,title,kind,habit_target,habit_period,habit_rest_days,target,status")
      .eq("status", "active");
    const rows = (goals ?? []) as GoalRow[];
    const streakIds = rows.filter((g) => kindHasStreak(g.kind)).map((g) => g.id);
    if (streakIds.length === 0) return { today: [], week: [], month: [] };

    const { data: evidence } = await db
      .from("goal_evidence")
      .select("goal_id,day,amount")
      .in("goal_id", streakIds)
      .lte("day", today)
      .limit(5000);

    return buildGoalOverview(rows, (evidence ?? []) as EvidenceRow[], today);
  } catch {
    return { today: [], week: [], month: [] };
  }
}
