// Remove the streak entries that are now redundant, leaving the day counted.
//
// WHAT THIS IS FOR: between 2026-09-22 and 2026-09-24 the streak system added a todo for every
// streak and matched existing ones by TITLE, so the plan's own block for the same habit ("Eine Seite
// in „Secure" lesen", "Frühstück", "Kochen: Tofu-Wraps") did not count and a second, timless entry
// appeared beside it ("Eine Seite lesen", "Gesund essen"). The user noticed on three consecutive
// days and deleted them by hand. lib/day.ts now matches BY GOAL, so no new pair is created — this
// removes the ones that already are, on a day where the goal is represented by something else.
//
// IT IS DELIBERATELY NARROW, because deleting on a live day is how a day silently loses its
// evidence:
//   · only ACTIVE todos (never a done one — a completed task is the record that advanced the streak),
//   · only ones with NO planned_time (the auto entries have no slot; a scheduled block does),
//   · only when the SAME goal has another non-archived todo that day (the day stays counted),
//   · only on the day given (default today), and every removal is verified afterwards.
//
// Run: npm run day:dedupe-streaks            (dry run — report only)
//      npm run day:dedupe-streaks -- --apply
//      npm run day:dedupe-streaks -- --day=2026-09-23 --apply
import { createServiceClient } from "../src/lib/supabase";
import { localDay } from "../src/lib/day";

const args = process.argv.slice(2);
const APPLY = args.includes("--apply");
const day = args.find((a) => a.startsWith("--day="))?.split("=")[1] ?? localDay();

interface Row {
  id: string;
  title: string;
  status: string;
  planned_time: string | null;
  goal_id: string | null;
}

const line = (s = "") => console.log(`  ${s}`);

async function main(): Promise<void> {
  console.log(APPLY ? "APPLYING\n" : "DRY RUN (add --apply to write)\n");
  const db = createServiceClient();

  const { data, error } = await db
    .from("items")
    .select("id,title,status,planned_time,goal_id")
    .eq("type", "todo")
    .eq("planned_for", day)
    .neq("status", "archived");
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as Row[];

  const byGoal = new Map<string, Row[]>();
  for (const r of rows) {
    if (!r.goal_id) continue;
    const list = byGoal.get(r.goal_id) ?? [];
    list.push(r);
    byGoal.set(r.goal_id, list);
  }

  const targets: { row: Row; keptBy: Row }[] = [];
  for (const [, group] of byGoal) {
    // The day stays counted as long as one row for the goal survives.
    for (const r of group) {
      if (r.status !== "active") continue;
      if (r.planned_time) continue;
      const keeper = group.find((o) => o.id !== r.id);
      if (!keeper) continue;
      targets.push({ row: r, keptBy: keeper });
    }
  }

  line(`${day}: ${rows.length} todo(s), ${byGoal.size} goal-linked group(s), ${targets.length} redundant`);
  for (const t of targets) {
    line(`remove  "${t.row.title}" (active, no time, goal-linked) — the day stays counted by "${t.keptBy.title}"`);
  }

  if (!APPLY) {
    console.log(`\nNothing was written. ${targets.length} row(s) would be deleted.`);
    return;
  }

  let removed = 0;
  let problems = 0;
  for (const t of targets) {
    const { error: delErr } = await db.from("items").delete().eq("id", t.row.id);
    if (delErr) {
      line(`FAILED "${t.row.title}": ${delErr.message}`);
      problems++;
      continue;
    }
    const { data: after } = await db.from("items").select("id").eq("id", t.row.id).maybeSingle();
    const ok = after === null;
    line(ok ? `deleted "${t.row.title}" (verified gone)` : `UNEXPECTED: "${t.row.title}" is still there`);
    if (!ok) problems++;
    else removed++;
  }

  const { count } = await db
    .from("items")
    .select("id", { count: "exact", head: true })
    .eq("type", "todo")
    .eq("planned_for", day)
    .neq("status", "archived");
  console.log(`\n${removed} removed, ${problems} problem(s); ${day} now holds ${count ?? "?"} todo(s)`);
  if (problems) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
