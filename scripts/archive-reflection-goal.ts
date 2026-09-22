// Remove the dead "Tägliche Abend-Reflexion" goal — and record WHY in memory, so the
// coach does not recreate it and can explain it if asked.
//
// HIS WORDS (2026-09-22, in chat): "the journal streak should be removed" / "es gibt halt
// grad eine tote Journal streak bei 0. die soll weg".
//
// WHY IT WAS DEAD — measured, not guessed. A goal's `progress` advances through exactly two
// channels:
//   - a journal entry that the journal AI judged to advance the goal (journal.ts ->
//     incrementGoalProgress), or
//   - its milestones, when it has any (milestones.ts -> syncGoalProgress, progress =
//     count(done)/count(all)).
// The evening reflection is written to `daily_reflections` (the checklist + went_well /
// could_improve), which is NEITHER of those. So the counter could not move, ever, no matter
// how many reflections were completed — while the habit itself was being kept: the real
// streak is computed from `daily_reflections` by getReflectionStreak() and shown in Stats
// and in the evening narration ("N-day wake-up-reflection streak"). The goal was a second,
// broken counter for a habit that already had a working one.
//
// Archiving, not deleting: same as the other duplicate reflection goal, and `archived` is
// what every active-only reader already filters on, so this is reversible from the admin
// side without touching history. Its 10 linked todos keep their goal_id; nothing is orphaned.
//
// Run: npm run archive:reflection-goal            (dry run)
//      npm run archive:reflection-goal -- --apply
import { createServiceClient } from "../src/lib/supabase";
import { updateGoal } from "../src/lib/goals";
import { upsertFact } from "../src/lib/memory";

const APPLY = process.argv.includes("--apply");
const TITLE = "Tägliche Abend-Reflexion";

const FACT =
  "Ziel 'Tägliche Abend-Reflexion' am 22.09.2026 archiviert (nicht gelöscht): sein Zähler " +
  "konnte nie steigen, weil Ziel-Fortschritt nur aus Journal-Einträgen oder Meilensteinen " +
  "kommt — die Abend-Reflexion landet aber in daily_reflections. Der echte Streak läuft über " +
  "getReflectionStreak (Stats + Abend-Narration). Kein zweites Ziel für dieselbe Gewohnheit anlegen.";

const line = (s: string) => console.log(`  ${s}`);

async function main(): Promise<void> {
  const db = createServiceClient();
  console.log(APPLY ? "APPLYING\n" : "DRY RUN (add --apply)\n");

  const { data, error } = await db
    .from("goals")
    .select("id,title,status,cadence,target,progress,description")
    .eq("title", TITLE)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) {
    console.log(`No goal titled "${TITLE}". Nothing to do.`);
    return;
  }
  const goal = data as {
    id: string;
    title: string;
    status: string;
    cadence: string | null;
    target: number | null;
    progress: number;
    description: string | null;
  };

  line(`found   ${goal.id}`);
  line(`        "${goal.title}"  [${goal.status}] cadence=${goal.cadence} progress=${goal.progress}/${goal.target ?? "–"}`);

  if (goal.status === "archived") {
    line("already archived — nothing to change");
  } else {
    line(`would set status → archived (progress and history untouched)`);
  }
  line(`would record the reason in memory under topic "Ziele" (key: abend_reflexion_ziel);`);
  line(`        that supersedes the open fact "Entscheidung archivieren vs. umbenennen noch offen".`);

  if (!APPLY) {
    console.log("\nNothing was written.");
    return;
  }

  if (goal.status !== "archived") {
    await updateGoal(goal.id, { status: "archived" });
  }

  // Verify by re-reading, and compare the whole row: only `status` and `updated_at` may move.
  const { data: after } = await db.from("goals").select("*").eq("id", goal.id).maybeSingle();
  const a = (after ?? {}) as Record<string, unknown>;
  const moved = Object.keys(a).filter((k) => {
    if (k === "updated_at") return false;
    if (k === "description") return a[k] !== goal.description;
    if (k in goal) return String(a[k]) !== String((goal as unknown as Record<string, unknown>)[k]);
    return false;
  });
  line(`after   status=${a.status} progress=${a.progress} target=${a.target}`);
  if (moved.length > 1 || (moved.length === 1 && moved[0] !== "status")) {
    console.error(`UNEXPECTED: these columns moved: ${moved.join(", ")}`);
    process.exitCode = 1;
  }

  const { fact, changed } = await upsertFact({
    topic: "Ziele",
    key: "abend_reflexion_ziel",
    value: FACT,
    kind: "durable",
    source: "archive-reflection-goal",
  });
  line(`memory  ${changed ? "written" : "unchanged"}: ${fact?.key ?? "abend_reflexion_ziel"}`);

  const { data: active } = await db
    .from("goals")
    .select("id,title,progress")
    .eq("status", "active")
    .order("created_at", { ascending: true });
  console.log(`\nactive goals now: ${(active ?? []).length}`);
  for (const g of (active ?? []) as { title: string; progress: number }[]) {
    line(`${String(g.progress).padStart(3)}  ${g.title}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
