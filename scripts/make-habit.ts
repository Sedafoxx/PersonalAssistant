// Turn an existing goal into a habit — the conversion the assistant could not do on 2026-09-22.
//
// WHAT HAPPENED: the user asked Nova (in the evening conversation) to make "Mehr lesen" a streak.
// Nova answered "Umgestellt: «Mehr lesen» ist jetzt ein Habit" — and nothing had been written,
// because `kind`/`habit_sources` existed in the goals table, in GOAL_COLS and in UpdateGoalInput
// but NOT in the update_goal tool schema. The schema is fixed (claude-tools.ts), and the tool now
// refuses unknown fields and reports success:false instead of letting a claim outrun the write.
// This script exists so the conversion the user actually asked for can be completed, and so the
// next one is one command.
//
// A HABIT'S NUMBER IS DERIVED: `progress` is recomputed from the evidence ledger (lib/habits.ts),
// one per day, so whatever the milestone tree had accumulated is replaced by the streak — that is
// the point of the conversion, not a side effect.
//
// MILESTONES ARE NEVER DELETED BY DEFAULT. A habit ignores them; they stay as history. The one
// exception is an explicit --drop-open-milestones, which removes ONLY milestones nobody completed
// (a done milestone is a record of an achievement, and this script will not touch it).
//
// Run: npm run goal:habit -- "Mehr lesen"                             (dry run)
//      npm run goal:habit -- "Mehr lesen" --sources=reflection --apply
//      npm run goal:habit -- "Mehr lesen" --apply --drop-open-milestones
import { createServiceClient } from "../src/lib/supabase";
import { getGoals, updateGoal, type EvidenceSource } from "../src/lib/goals";
import { deleteMilestone, getMilestones } from "../src/lib/milestones";
import { getHabitSummaries, habitLine, syncHabitProgress } from "../src/lib/habits";

const args = process.argv.slice(2);
const APPLY = args.includes("--apply");
const DROP_OPEN = args.includes("--drop-open-milestones");
const title = args.find((a) => !a.startsWith("--"));
const sourcesArg = args.find((a) => a.startsWith("--sources="))?.split("=")[1];
const checklistArg = args.find((a) => a.startsWith("--checklist="))?.split("=")[1];

const SOURCES: EvidenceSource[] = sourcesArg
  ? (sourcesArg.split(",").map((s) => s.trim()) as EvidenceSource[])
  : ["reflection"];

const line = (s = "") => console.log(`  ${s}`);

async function main(): Promise<void> {
  if (!title) {
    console.error('usage: npm run goal:habit -- "Goal title" [--sources=reflection,task] [--checklist=move] [--apply] [--drop-open-milestones]');
    process.exitCode = 1;
    return;
  }

  const goals = await getGoals();
  const goal = goals.find((g) => g.title.trim().toLowerCase() === title.trim().toLowerCase());
  if (!goal) {
    console.error(`no active goal titled "${title}". Active titles:`);
    for (const g of goals) console.error(`  - ${g.title}`);
    process.exitCode = 1;
    return;
  }

  const milestones = await getMilestones(goal.id);
  console.log(APPLY ? "APPLYING\n" : "DRY RUN (add --apply to write)\n");
  line(`"${goal.title}"`);
  line(`kind=${goal.kind}  progress=${goal.progress}  sources=${JSON.stringify(goal.habit_sources)}`);
  line(`milestones: ${milestones.length ? milestones.map((m) => `${m.done ? "done" : "open"} "${m.title}"`).join(" | ") : "none"}`);

  if (goal.kind === "habit") {
    const summaries = await getHabitSummaries([goal.id]);
    const s = summaries.get(goal.id);
    line(`already a habit${s ? ` — ${habitLine(s)}` : ""}`);
  } else {
    line(`→ kind=habit, habit_sources=${JSON.stringify(SOURCES)}${checklistArg ? `, habit_checklist=${checklistArg}` : ""}`);
    line(`  progress becomes the streak from the evidence ledger (was ${goal.progress} from the tree)`);
  }

  const drop = DROP_OPEN ? milestones.filter((m) => !m.done) : [];
  if (DROP_OPEN) {
    line(
      drop.length
        ? `dropping ${drop.length} milestone(s) nobody completed: ${drop.map((m) => `"${m.title}"`).join(", ")}`
        : "nothing to drop (every milestone is completed)"
    );
    const kept = milestones.filter((m) => m.done);
    if (kept.length) line(`keeping ${kept.length} completed milestone(s) as history: ${kept.map((m) => `"${m.title}"`).join(", ")}`);
  }

  if (!APPLY) {
    console.log("\nNothing was written.");
    return;
  }

  await updateGoal(goal.id, {
    kind: "habit",
    habit_sources: SOURCES,
    ...(checklistArg !== undefined ? { habit_checklist: checklistArg || null } : {}),
  });

  for (const m of drop) {
    await deleteMilestone(m.id);
    line(`deleted open milestone "${m.title}"`);
  }

  // The number is derived, so ask the ledger for it now rather than inventing one.
  await syncHabitProgress(goal.id);

  const after = (await getGoals()).find((g) => g.id === goal.id);
  const remaining = await getMilestones(goal.id);
  const summaries = await getHabitSummaries([goal.id]);
  const s = summaries.get(goal.id);

  console.log("\nresult");
  line(`kind=${after?.kind}  progress=${after?.progress}  sources=${JSON.stringify(after?.habit_sources)}`);
  line(s ? habitLine(s) : "no evidence days yet — the streak starts at the next reflection");
  line(`milestones now: ${remaining.length}`);

  const ok = after?.kind === "habit" && after?.habit_sources?.length === SOURCES.length;
  line(ok ? "conversion verified" : "UNEXPECTED: the goal did not take the habit fields");
  if (!ok) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
