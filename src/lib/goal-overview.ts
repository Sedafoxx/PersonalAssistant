// THE GOALS, IN THREE HORIZONS — for the Today tab (his ask, 2026-11-09).
//
//   "Today-Tab soll beim Runterscrollen die Ziele featuren: oben die heutigen Tagesziele (die Streaks, die
//    heute leben), beim Weiterscrollen Wochen- und Monatsziele mit Fortschritt (z.B. '1/1 diese Woche'),
//    nicht nur als leere Liste. Wichtig: Tagesansicht darf nicht zugemüllt werden."
//
// WHERE THE HORIZONS COME FROM — nothing here is invented:
//   · DAY   = a goal that keeps a streak with `habit_period = "day"` (Morgens meditieren, Gesund essen…).
//   · WEEK  = the same, with `habit_period = "week"` ("mindestens einmal die Woche", 2026-10-07).
//   · MONTH = `cadence = "monthly"` — the only monthly notion the data has (migration 0024/0032 use it, and
//             the two live goals on it are exactly the monthly ones he keeps).
// A goal whose horizon cannot be named this way is left OUT rather than guessed into a bucket: the Today tab
// must stay clear, and a wrong label is worse than no row (his own rule about the calendar telling the truth).
//
// THE NUMBERS: day and week counts are the EVIDENCE ledger summed inside the current period, never a stored
// counter — the ledger is the truth and `progress` is a convenience (see lib/habits.ts). Tree goals show their
// milestone progress, which milestone code owns.
//
// The grouping is PURE (`buildGoalOverview`) so a test can pin the horizons and the labels without a database.

import { createServiceClient } from "./supabase";
import { logicalDay } from "./dates";
import { kindHasStreak, type GoalKind, type HabitPeriod } from "./goal-kind";
import { mondayOf } from "./week";

export type GoalBucket = "today" | "week" | "month";

export interface GoalLine {
  id: string;
  title: string;
  bucket: GoalBucket;
  /** Is this horizon's requirement already met? Drives the tick, never the number. */
  done: boolean;
  /** The number itself — "1/1", "2/3", "🔥 12". Short by design: the Today tab is not a stats page. */
  label: string;
  /** The horizon in words — "heute offen", "diese Woche", "diesen Monat". */
  meta: string;
}

export interface GoalOverview {
  today: GoalLine[];
  week: GoalLine[];
  month: GoalLine[];
}

/** The columns this reader needs from `goals`. */
export interface GoalRow {
  id: string;
  title: string | null;
  kind: string | null;
  cadence: string | null;
  progress: number | null;
  target: number | null;
  habit_target: number | null;
  habit_period: string | null;
  status: string | null;
}

/** Evidence, folded to what the periods need. */
export interface EvidenceRow {
  goal_id: string;
  day: string;
  amount: number | null;
}

/** The part of HabitSummary this reader uses (kept small so the pure function stays testable). */
export interface StreakFacts {
  streak: number;
  lastDay: string | null;
  period: HabitPeriod;
}

const sum = (rows: EvidenceRow[]): number => rows.reduce((n, r) => n + (typeof r.amount === "number" ? r.amount : 1), 0);

/** Everything counted on or after the Monday of `today`'s week. */
const inThisWeek = (row: EvidenceRow, today: string): boolean => row.day >= mondayOf(today) && row.day <= today;

/** Everything counted in today's calendar month. */
const inThisMonth = (row: EvidenceRow, today: string): boolean =>
  row.day.slice(0, 7) === today.slice(0, 7) && row.day <= today;

/**
 * The horizons, pure. `facts` is keyed by goal id; a goal with no evidence still gets a line (a streak that
 * has never run is information: it is the one you have not started).
 */
export function buildGoalOverview(
  goals: GoalRow[],
  facts: Map<string, StreakFacts>,
  evidence: EvidenceRow[],
  today: string
): GoalOverview {
  const out: GoalOverview = { today: [], week: [], month: [] };

  for (const g of goals) {
    if (g.status !== "active") continue;
    const title = (g.title ?? "").trim();
    if (!title) continue;
    const kind = (g.kind ?? "tree") as GoalKind;
    const period = (g.habit_period === "week" ? "week" : "day") as HabitPeriod;
    const own = evidence.filter((r) => r.goal_id === g.id);

    // MONTH first: a monthly cadence is the strongest statement about the horizon, and a goal belongs to one
    // bucket only — the whole point is a stair, not the same goal three times.
    if ((g.cadence ?? "") === "monthly") {
      if (kindHasStreak(kind)) {
        const target = g.habit_target ?? g.target ?? 1;
        const units = sum(own.filter((r) => inThisMonth(r, today)));
        out.month.push({
          id: g.id,
          title,
          bucket: "month",
          done: units >= target,
          label: `${Math.min(units, target)}/${target}`,
          meta: units >= target ? "diesen Monat geschafft" : "diesen Monat",
        });
      } else {
        const target = g.target ?? null;
        const progress = g.progress ?? 0;
        out.month.push({
          id: g.id,
          title,
          bucket: "month",
          done: target !== null && progress >= target,
          label: target !== null ? `${Math.min(progress, target)}/${target}` : `${progress}`,
          meta: "diesen Monat",
        });
      }
      continue;
    }

    // Streaks: the period decides the horizon, the ledger supplies the number.
    if (kindHasStreak(kind)) {
      if (period === "week") {
        const target = g.habit_target ?? g.target ?? 1;
        const units = sum(own.filter((r) => inThisWeek(r, today)));
        const f = facts.get(g.id);
        out.week.push({
          id: g.id,
          title,
          bucket: "week",
          done: units >= target,
          label: `${Math.min(units, target)}/${target}`,
          meta:
            units >= target
              ? "diese Woche geschafft"
              : f && f.streak > 0
                ? `diese Woche · ${f.streak} ${f.streak === 1 ? "Woche" : "Wochen"}`
                : "diese Woche offen",
        });
        continue;
      }
      const f = facts.get(g.id);
      const keptToday = !!f?.lastDay && f.lastDay === today;
      out.today.push({
        id: g.id,
        title,
        bucket: "today",
        done: keptToday,
        label: f && f.streak > 0 ? `🔥 ${f.streak}` : "–",
        meta: keptToday ? "heute erledigt" : "heute offen",
      });
    }
    // A tree goal without a monthly cadence has no horizon this view can name — it stays in the goals/stats
    // view rather than being guessed into one here.
  }

  // Open before done, so the part still to do is the part you read.
  const order = (a: GoalLine, b: GoalLine): number => Number(a.done) - Number(b.done) || a.title.localeCompare(b.title);
  out.today.sort(order);
  out.week.sort(order);
  out.month.sort(order);
  return out;
}

/**
 * The live version: three queries, then the pure grouping. Best-effort by contract — a failure returns empty
 * buckets, because a goals strip must never take the Today tab down with it.
 */
export async function getGoalOverview(today = logicalDay()): Promise<GoalOverview> {
  try {
    const db = createServiceClient();
    const { data: goals } = await db
      .from("goals")
      .select("id,title,kind,cadence,progress,target,habit_target,habit_period,status")
      .eq("status", "active");
    const rows = (goals ?? []) as GoalRow[];
    if (rows.length === 0) return { today: [], week: [], month: [] };

    const ids = rows.map((g) => g.id);
    const monthStart = `${today.slice(0, 7)}-01`;
    const { data: evidence } = await db
      .from("goal_evidence")
      .select("goal_id,day,amount")
      .in("goal_id", ids)
      .gte("day", monthStart)
      .lte("day", today);

    // Streaks come from the one reader that owns them (lib/habits.ts), not from a second implementation.
    const { getHabitSummaries } = await import("./habits");
    const habitIds = rows.filter((g) => kindHasStreak(g.kind)).map((g) => g.id);
    const summaries = habitIds.length > 0 ? await getHabitSummaries(habitIds, today) : new Map();
    const facts = new Map<string, StreakFacts>();
    for (const [id, s] of summaries) {
      facts.set(id, { streak: s.streak, lastDay: s.lastDay, period: s.period });
    }

    return buildGoalOverview(rows, facts, (evidence ?? []) as EvidenceRow[], today);
  } catch {
    return { today: [], week: [], month: [] };
  }
}
