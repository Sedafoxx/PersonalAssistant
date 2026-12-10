// Take the STREAK rows off one day — the leftovers of the old "a todo per streak" behaviour.
//
// Run: npm run day:clear-streaks            (today)
//      npm run day:clear-streaks -- 2026-11-21
//      npm run day:clear-streaks -- --list  (which days still carry a streak row, no writes)
//
// WHY THIS EXISTS: until 2026-11-20 the day plan wrote a todo for every active streak, so his real days
// are full of rows like "Morgens meditieren" that belong on the flame grid and not in the plan. His spec:
// "Streaks dürfen NICHT als Tasks im Tagesplan auftauchen. … Der Tagesplan soll nur echte, konkrete
// Aufgaben enthalten, keine Streak-Habits."
//
// From now on writePlan clears them on its own; this script is for the days that are already written, and
// for checking a day without planning it. It ARCHIVES (never deletes): the row, its goal link, its day and
// its history stay readable, it just leaves the list.

import { clearStreakTodos, localDay } from "../src/lib/day";
import { createServiceClient } from "../src/lib/supabase";
import { getGoals } from "../src/lib/goals";
import { kindHasStreak } from "../src/lib/goal-kind";

/** Every ACTIVE todo that belongs to a streak, grouped by its day — the state this change is about. */
async function listLeftovers(): Promise<void> {
  const db = createServiceClient();
  const streakIds = new Set(
    (await getGoals("active")).filter((g) => kindHasStreak(g.kind)).map((g) => g.id)
  );
  const { data, error } = await db
    .from("items")
    .select("id,title,planned_for,goal_id,status")
    .eq("type", "todo")
    .eq("status", "active")
    .not("planned_for", "is", null)
    .order("planned_for", { ascending: true });
  if (error) throw new Error(error.message);
  const rows = ((data ?? []) as { title: string; planned_for: string; goal_id: string | null }[]).filter(
    (r) => !!r.goal_id && streakIds.has(r.goal_id)
  );
  if (!rows.length) {
    console.log("No active streak row anywhere — nothing to clean.");
    return;
  }
  const byDay = new Map<string, string[]>();
  for (const r of rows) {
    const list = byDay.get(r.planned_for) ?? [];
    list.push(r.title);
    byDay.set(r.planned_for, list);
  }
  for (const [day, titles] of byDay) {
    console.log(`${day}: ${titles.length} streak row(s) — ${titles.join(", ")}`);
  }
  console.log(
    `\nClean a day with: npm run day:clear-streaks -- <YYYY-MM-DD>  (or just plan it — writePlan does it)`
  );
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.includes("--list")) {
    await listLeftovers();
    return;
  }
  const arg = args.find((a) => /^\d{4}-\d{2}-\d{2}$/.test(a));
  const day = arg ?? localDay();
  console.log(`Taking streak rows off ${day} …`);
  const result = await clearStreakTodos(day);
  if (result.removed === 0) {
    console.log(`Nothing to do: ${day} carries no active streak row.`);
  } else {
    console.log(`${result.removed} row(s) archived — they are flames on Today, not plan rows:`);
    for (const title of result.titles) console.log(`  - ${title}`);
  }
}

main().catch((err) => {
  console.error("clear-streak-todos failed:", err);
  process.exitCode = 1;
});
