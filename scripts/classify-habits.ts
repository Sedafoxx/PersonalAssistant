// Decide which goals are HABITS (streak counters) and which stay TREES (milestone paths).
//
// His idea named three examples — "Morgens Sport machen", "Abend-Reflexion", "Mehr lesen" — and
// asked that the app ASK when a goal is created, which it now does (create_goal takes kind).
// This script is for the goals that already existed before that question was possible.
//
// It prints EVERY active goal with the evidence it already has, so the classification is made
// against data rather than taste, and it flips only the goals listed below — never "whatever
// looks like a habit". A flip is not cosmetic: a habit's `progress` stops being a counted number
// and becomes the number of days its evidence proves, which is why every flip prints before →
// after. A goal with MILESTONES is refused: its tree is what its progress already means.
//
// Run: npm run habits:classify            (dry run — the table and the plan)
//      npm run habits:classify -- --apply
import { createServiceClient } from "../src/lib/supabase";
import { syncHabitProgress } from "../src/lib/habits";
import type { EvidenceSource } from "../src/lib/goals";

const APPLY = process.argv.includes("--apply");

interface Flip {
  title: string;
  sources: EvidenceSource[];
  checklist?: string;
  why: string;
}

/**
 * The flips, with the reason each one is a habit. Keep this list short and argued: a goal that
 * is really a path (milestones, a finish line) belongs in a tree, and guessing wrong makes its
 * number meaningless in a way that is hard to notice.
 *
 * MEASURED 2026-09-22, and the reason this script refuses instead of guessing: three of the four
 * goals I had proposed as habits turned out to ALREADY HAVE MILESTONES — "Mehr lesen" (2),
 * "Regelmäßig Tennis spielen" (1), "Zeit mit Freunden genießen" (1). Their trees are what their
 * progress means, so they stay trees and the script says so on every run. Only "Gesund essen"
 * (0 milestones, 7 days of evidence) was a genuine habit. Two more are candidates but were left
 * alone deliberately: "In mein Zuhause investieren" (3 days) and "In eigene Projekte
 * investieren" (4 days) look like projects that may still get milestones.
 */
const FLIPS: Flip[] = [
  {
    title: "Mehr lesen",
    sources: ["task", "journal"],
    why: "he named reading as a habit himself: reading is something you do repeatedly, and it already has four days of evidence — counting journal bumps (1) understates it",
  },
  {
    title: "Regelmäßig Tennis spielen",
    sources: ["task", "journal"],
    why: "'regelmäßig' is the whole point of the goal — a cadence, not a milestone path; three days of evidence, target 1 was a placeholder",
  },
  {
    title: "Zeit mit Freunden genießen",
    sources: ["task", "journal"],
    why: "happens in repeats, not steps; two days of evidence and target 1 was a placeholder",
  },
  {
    title: "Gesund essen",
    sources: ["task", "journal"],
    why: "daily behaviour with seven days of evidence behind it; counted progress (2) tells him much less than '7 of the last 30 days'",
  },
];

async function main(): Promise<void> {
  const db = createServiceClient();
  console.log(APPLY ? "APPLYING\n" : "DRY RUN (add --apply)\n");

  const { data: goalRows, error } = await db
    .from("goals")
    .select("id,title,kind,status,cadence,target,progress,habit_sources,habit_checklist")
    .eq("status", "active")
    .order("created_at", { ascending: true });
  if (error) throw new Error(error.message);
  const goals = (goalRows ?? []) as Record<string, unknown>[];

  // Distinct DAYS of evidence per goal. Counting rows here instead of days was a bug in the
  // first version of this script — two sources on one day would have been reported as two.
  const { data: evidence } = await db.from("goal_evidence").select("goal_id,day");
  const daysByGoal = new Map<string, Set<string>>();
  for (const row of (evidence ?? []) as { goal_id: string; day: string }[]) {
    if (!daysByGoal.has(row.goal_id)) daysByGoal.set(row.goal_id, new Set());
    daysByGoal.get(row.goal_id)!.add(row.day);
  }

  const { data: milestoneRows } = await db.from("goal_milestones").select("goal_id");
  const milestones = new Map<string, number>();
  for (const m of (milestoneRows ?? []) as { goal_id: string }[]) {
    milestones.set(m.goal_id, (milestones.get(m.goal_id) ?? 0) + 1);
  }

  console.log("every active goal, with the evidence it already has:\n");
  for (const g of goals) {
    const id = String(g.id);
    console.log(
      `  ${String(g.kind).padEnd(5)} ${String(g.title).slice(0, 32).padEnd(34)}` +
        `progress=${String(g.progress).padStart(3)}  milestones=${String(milestones.get(id) ?? 0).padStart(2)}` +
        `  evidence-days=${String(daysByGoal.get(id)?.size ?? 0).padStart(3)}` +
        (g.habit_checklist ? `  checklist=${g.habit_checklist}` : "")
    );
  }

  console.log(`\n${FLIPS.length} flip(s) proposed:\n`);
  let changed = 0;

  for (const flip of FLIPS) {
    const goal = goals.find(
      (g) => String(g.title).toLowerCase() === flip.title.toLowerCase()
    );
    if (!goal) {
      console.log(`  skip   "${flip.title}" — not an active goal`);
      continue;
    }
    const id = String(goal.id);
    if (goal.kind === "habit") {
      console.log(`  keep   "${flip.title}" — already a habit`);
      continue;
    }
    if ((milestones.get(id) ?? 0) > 0) {
      console.log(
        `  REFUSE "${flip.title}" — it has ${milestones.get(id)} milestone(s), so its tree is what its progress means`
      );
      continue;
    }

    const evidenceDays = daysByGoal.get(id)?.size ?? 0;
    console.log(
      `  flip   "${flip.title}" → habit, sources=${flip.sources.join("+")}${
        flip.checklist ? ` checklist=${flip.checklist}` : ""
      }`
    );
    console.log(`         why: ${flip.why}`);
    console.log(`         progress ${goal.progress} → ${evidenceDays} (derived from its evidence)`);

    if (APPLY) {
      const { error: upErr } = await db
        .from("goals")
        .update({
          kind: "habit",
          habit_sources: flip.sources,
          habit_checklist: flip.checklist ?? null,
          updated_at: new Date().toISOString(),
        })
        .eq("id", id);
      if (upErr) {
        console.log(`         ! failed: ${upErr.message}`);
        continue;
      }
      const written = await syncHabitProgress(id);
      if (written !== evidenceDays) {
        console.log(`         ! sync wrote ${written}, expected ${evidenceDays} — investigate`);
        process.exitCode = 1;
      }
      changed++;
    }
  }

  console.log(
    APPLY
      ? `\n${changed} goal(s) turned into habits.`
      : "\nNothing was written. Re-run with --apply."
  );
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
