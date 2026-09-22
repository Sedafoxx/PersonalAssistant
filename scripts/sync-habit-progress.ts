// Bring `goals.progress` in line with the evidence ledger for every habit goal.
//
// WHY THIS EXISTS: a habit's progress is DERIVED — the number of distinct days its evidence
// proves. The live writers keep it in sync on every event, but a BULK import (the 0032/0033
// backfills) writes evidence straight into the table, so the stored number is left behind: on
// 2026-09-22 "Morgens Sport machen" showed 5 while its ledger already held 10 days.
//
// Re-runnable and safe by construction: it only ever writes `progress = count(distinct days)`,
// never touches evidence, and reports the before/after so a surprising number is visible rather
// than silent. Tree goals are skipped — their progress belongs to their milestones.
//
// Run: npm run habits:sync            (dry run — prints what would change)
//      npm run habits:sync -- --apply
import { createServiceClient } from "../src/lib/supabase";
import { syncHabitProgress } from "../src/lib/habits";

const APPLY = process.argv.includes("--apply");

async function main(): Promise<void> {
  const db = createServiceClient();
  console.log(APPLY ? "APPLYING\n" : "DRY RUN (add --apply)\n");

  const { data, error } = await db
    .from("goals")
    .select("id,title,kind,progress,status")
    .eq("kind", "habit")
    .order("created_at", { ascending: true });
  if (error) throw new Error(error.message);
  const habits = (data ?? []) as {
    id: string;
    title: string;
    progress: number;
    status: string;
  }[];

  if (habits.length === 0) {
    console.log("No habit goals. Nothing to do.");
    return;
  }

  let changed = 0;
  for (const goal of habits) {
    const { data: rows } = await db.from("goal_evidence").select("day").eq("goal_id", goal.id);
    const days = new Set((rows ?? []).map((r) => (r as { day: string }).day)).size;
    const note = days === goal.progress ? "in sync" : `→ ${days} (was ${goal.progress})`;
    console.log(`  [${goal.status}] ${goal.title.padEnd(34)} ${note}`);
    if (needsSync(days, goal.progress) && APPLY) {
      // The one writer that owns this number for a habit.
      const written = await syncHabitProgress(goal.id);
      if (written !== days) {
        console.error(`  ! ${goal.title}: sync wrote ${written}, expected ${days} — investigate`);
        process.exitCode = 1;
      }
      changed++;
    }
  }

  console.log(
    APPLY
      ? `\n${changed} habit goal(s) re-derived from their evidence.`
      : `\n${habits.length} habit goal(s) checked, nothing written.`
  );
}

/** Only goals whose stored number differs from the ledger are worth writing. */
function needsSync(days: number, progress: number): boolean {
  return days !== progress;
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
