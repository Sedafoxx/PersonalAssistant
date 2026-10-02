import { createServiceClient } from "./supabase";
import { getGoals, type Goal } from "./goals";
import {
  dayOffset,
  summariseLifeKpis,
  type EvidenceRow,
  type ItemRow,
  type LifeKpis,
  type MilestoneRow,
  type StateCoverage,
} from "./kpi-rules";

// The fetching half of the life board. All the RULES live in lib/kpi-rules.ts, which imports nothing —
// so the part that decides what he is told about his life can be tested without credentials, and the part
// that reads his data cannot quietly contain a rule.
export * from "./kpi-rules";

/**
 * The state instrument, MEASURED rather than assumed: how many days actually carry a mood reading.
 *
 * This exists because the plan's "state" family nearly shipped on a broken instrument: mood is stored in
 * coach_checkins (not in the reflections, which have no mood column at all), and there are 16 readings in
 * 60 days — 10 of them a 4. So the board asks "is this an instrument?" instead of drawing a line through
 * whatever points happen to exist, and says so when it is not.
 */
export async function getStateCoverage(days = 28): Promise<StateCoverage> {
  try {
    const db = createServiceClient();
    const from28 = new Date(Date.now() - (days - 1) * 86400000).toISOString().slice(0, 10);
    const from7 = new Date(Date.now() - 6 * 86400000).toISOString().slice(0, 10);
    const { data } = await db
      .from("coach_checkins")
      .select("day,mood")
      .not("mood", "is", null)
      .gte("day", from28);
    const rows = (data ?? []) as { day: string; mood: number | null }[];
    const readings28 = new Set(rows.map((r) => r.day)).size;
    const readings7 = new Set(rows.filter((r) => r.day >= from7).map((r) => r.day)).size;
    const today = new Date().toISOString().slice(0, 10);
    // Coverage, not variance: a reading on most days is an instrument; a handful is a souvenir. Below
    // half the days, the board refuses to draw a mood line and says why instead.
    return {
      readings7,
      readings28,
      usable: readings28 >= Math.floor(days / 2),
      moodToday: rows.some((r) => r.day === today),
    };
  } catch {
    return { readings7: 0, readings28: 0, usable: false, moodToday: false };
  }
}

/** Fetch + summarise. Best-effort per source, like everything else feeding the Stats tab. */
export async function getLifeKpis(todayDay?: string): Promise<LifeKpis> {
  const today = todayDay ?? new Date().toISOString().slice(0, 10);
  const from = dayOffset(today, -27);
  const db = createServiceClient();

  const [goals, evidenceRes, itemsRes, milestonesRes, state] = await Promise.all([
    getGoals("active").catch(() => [] as Goal[]),
    // `amount` is fetched now: consistency decides the state, but band 2 shows the size of the days, because
    // "one page" and "ten pages" are not the same event (his own idea about the reading streak).
    db.from("goal_evidence").select("goal_id,day,amount").gte("day", from).lte("day", today).limit(5000),
    db
      .from("items")
      .select("title,planned_for,status,type")
      .eq("type", "todo")
      .gte("planned_for", from)
      .lte("planned_for", today)
      .limit(2000),
    db.from("goal_milestones").select("goal_id,target_date,done").eq("done", false).limit(500),
    getStateCoverage(28),
  ]);

  const board = summariseLifeKpis({
    goals: goals.map((g) => ({ id: g.id, title: g.title, kind: g.kind })),
    evidence: (evidenceRes.data ?? []) as EvidenceRow[],
    items: (itemsRes.data ?? []) as ItemRow[],
    milestones: (milestonesRes.data ?? []) as MilestoneRow[],
    today,
  });
  return { ...board, state };
}
