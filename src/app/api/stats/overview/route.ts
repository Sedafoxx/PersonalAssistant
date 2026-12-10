import { NextResponse } from "next/server";
import { getLifeStats, type LifeStats } from "@/lib/journal";
import { getReflectionStreak } from "@/lib/reflection";
import { getGoals, type Goal } from "@/lib/goals";
import { getHabitSummaries, type HabitSummary } from "@/lib/habits";
import { kindHasStreak } from "@/lib/goal-kind";
import {
  getMilestonesByGoal,
  getMilestoneTaskCounts,
  type Milestone,
} from "@/lib/milestones";
import { getTaskTrend, getDayMetrics, getMovementToday, localDay } from "@/lib/day";
import { getMoodHistory, getDailyWins } from "@/lib/coach";
import { getLifeKpis } from "@/lib/kpis";
import { balance as coinBalance } from "@/lib/rewards";
import { recentLedgerNotes } from "@/lib/stats-notes";
import { recentReflectionWords } from "@/lib/week-words";

export const dynamic = "force-dynamic";

// One call that returns everything the Stats tab needs, so the UI makes a
// single request. Every source is best-effort: one missing table can never
// blank the page, and every number is coerced to a finite value.

const EMPTY_LIFE: LifeStats = {
  totalXp: 0,
  level: 1,
  xpIntoLevel: 0,
  xpForNextLevel: 100,
  streak: 0,
  statTotals: { health: 0, focus: 0, social: 0, creativity: 0, discipline: 0 },
  entryCount: 0,
  tasksXp: 0,
  tasksCompleted: 0,
};

const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

export async function GET() {
  try {
    const life = await getLifeStats().catch(() => EMPTY_LIFE);
    // No journal streak here any more: nothing writes journal_entries since the reflection took
    // over, so it was a frozen number. The reflection streak is the live one.
    const reflectionStreak = num(await getReflectionStreak().catch(() => 0));

    // THE PHONE CARD IS GONE (2026-12-06). Its table (`app_usage`) is written by the Android app, which is
    // discontinued, and the query failed outright in this project — so the card was a permanent "nothing recorded
    // today yet", which reads as a day without phone use. A source that can never arrive is not a statistic.
    //
    // WHAT HE ACTUALLY DID is now the ledger's notes: the one store that knows a gym session's sets and reps.
    const ledgerNotes = await recentLedgerNotes().catch(() => []);

    // AND WHAT HE SAID ABOUT IT (2026-12-06). His correction: "not everything can be measured in x/7. it is more of
    // a feeling and how i report." So the week's own words travel with the numbers — and they are the headline.
    const weekWords = await recentReflectionWords().catch(() => []);

    const activeGoals: Goal[] = await getGoals("active").catch(() => []);

    // Habit streaks: derived from the evidence ledger, not from progress or milestones — see
    // lib/habits.ts. One query for all habit goals, and best-effort like every other source, so
    // a missing table can never blank the Stats tab.
    const habitIds = activeGoals.filter((g) => kindHasStreak(g.kind)).map((g) => g.id);
    const habitSummaries = await getHabitSummaries(habitIds).catch(
      () => new Map<string, HabitSummary>()
    );

    let goalsWithMilestones: (Goal & { milestones: Milestone[] })[] = [];
    let milestoneTasks: Record<string, { open: number; done: number }> = {};
    try {
      const grouped = await getMilestonesByGoal(activeGoals.map((g) => g.id));
      goalsWithMilestones = activeGoals.map((g) => ({
        ...g,
        milestones: grouped[g.id] ?? [],
      }));

      // Attached-task tallies so the Stats tab can show "2 open / 3 done".
      const milestoneIds = goalsWithMilestones.flatMap((g) =>
        g.milestones.map((m) => m.id)
      );
      milestoneTasks = await getMilestoneTaskCounts(milestoneIds);
    } catch {
      goalsWithMilestones = activeGoals.map((g) => ({ ...g, milestones: [] }));
      milestoneTasks = {};
    }

    const taskTrend = await getTaskTrend(14).catch(() => []);
    const mood = await getMoodHistory(14).catch(
      () => [] as { day: string; mood: number | null }[]
    );
    const metrics = await getDayMetrics().catch(() => ({
      planned: 0,
      done: 0,
      requiredOpen: 0,
      optionalOpen: 0,
      xpEarned: 0,
    }));
    // "Which parts of life moved today" — same best-effort treatment as every
    // other source, so one failure can never blank the page.
    const movementToday = await getMovementToday().catch(() => ({
      day: localDay(),
      goals: [],
      goalsMoved: 0,
      tasksDone: 0,
      milestonesDone: 0,
    }));
    // Today's wins: habits ticked, reflection written, todos finished. This was
    // still being computed with no screen behind it once the Coach tab went (the
    // card lived there) — the Stats tab is where it belongs. Best-effort, and
    // null-safe all the way down: a missing reflection must not blank the page.
    const wins = await getDailyWins().catch(() => null);
    // The life board: per-dimension consistency, the one goal that went quiet, and planned-vs-done split
    // by who planned it. Best-effort like every other source, so a missing table cannot blank the tab.
    const kpis = await getLifeKpis().catch(() => null);
    // The coins, so XP can sit BESIDE the real scoreboard instead of competing with it: the rewards economy
    // is what actually buys something, and two currencies for one reward was part of why this tab read as a
    // drawer. XP stays (it is the long-horizon number), but smaller.
    const coins = await coinBalance().catch(() => null);

    return NextResponse.json({
      kpis,
      coins,
      life: {
        ...life,
        totalXp: num(life.totalXp),
        level: num(life.level),
        xpIntoLevel: num(life.xpIntoLevel),
        xpForNextLevel: num(life.xpForNextLevel),
        streak: num(life.streak),
        entryCount: num(life.entryCount),
        tasksXp: num(life.tasksXp),
        tasksCompleted: num(life.tasksCompleted),
      },
      reflectionStreak,
      ledgerNotes,
      weekWords,
      goals: goalsWithMilestones,
      milestoneTasks,
      habits: Object.fromEntries(habitSummaries),
      taskTrend: taskTrend.map((t) => ({
        day: t.day,
        planned: num(t.planned),
        done: num(t.done),
      })),
      mood: mood.map((m) => ({ day: m.day, mood: m.mood == null ? null : num(m.mood) })),
      today: { planned: num(metrics.planned), done: num(metrics.done) },
      movementToday: {
        day: movementToday.day,
        goals: movementToday.goals.map((g) => ({
          goal_id: g.goal_id,
          goal_title: g.goal_title,
          tasks_done: num(g.tasks_done),
          tasks_open: num(g.tasks_open),
          milestones_done: num(g.milestones_done),
        })),
        goalsMoved: num(movementToday.goalsMoved),
        tasksDone: num(movementToday.tasksDone),
        milestonesDone: num(movementToday.milestonesDone),
      },
      wins: {
        habits_done: num(wins?.habits_done),
        habits_total: num(wins?.habits_total),
        reflection_completed: !!wins?.reflection_completed,
        todos_completed: num(wins?.todos_completed),
        journaled: !!wins?.journaled,
        mood: wins?.mood == null ? null : num(wins.mood),
        lines: wins?.lines ?? [],
      },
    });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
