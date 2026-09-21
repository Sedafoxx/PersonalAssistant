// Merge the duplicate day tasks that the old idempotency window produced.
//
// WHAT HAPPENED: `findDayTaskByTitle` matched OPEN tasks only, so the "never a second copy
// of the same task on the same day" guard stopped working the moment the first copy was
// ticked. Plan the day in the morning, tick "Frühstück", plan the day again in the evening
// → the same task, same day, written twice. Measured: 7 pairs on 18./19.09, every one a pair
// of done rows of a recurring daily item. The guard is fixed in day.ts; this cleans up what
// it already created.
//
// HOW THE MERGE WORKS, and what it deliberately preserves:
//   - the survivor is the OLDEST row (it is the one that carries the original history);
//   - XP is never lost: if the survivor has no `xp_awarded` and the twin does, the award
//     moves to the survivor before the twin is removed, so the user's level cannot drop
//     because of a cleanup;
//   - the twin is then DELETED, because it is a byte-for-byte duplicate of a row that still
//     exists — there is nothing in it that is not in the survivor. (This is the one case
//     where deleting is correct: the alternative, keeping it as a hidden "archived" row,
//     would leave the day's done-count double-counting the task.)
//   - every merge is verified afterwards: the row count drops by exactly the number of
//     twins removed, and the XP total is unchanged.
//
// Run: npm run dedupe:day-tasks            (dry run — prints the plan)
//      npm run dedupe:day-tasks -- --apply
import { createServiceClient } from "../src/lib/supabase";

const APPLY = process.argv.includes("--apply");

interface Row {
  id: string;
  title: string;
  status: string;
  planned_for: string | null;
  resolved_at: string | null;
  xp_awarded: number | null;
  goal_id: string | null;
  milestone_id: string | null;
  created_at: string;
}

const line = (s: string) => console.log(`  ${s}`);

/** The same comparison day.ts uses, so the plan groups what the guard would call equal. */
function titleKey(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9\u00c0-\u024f]+/g, " ")
    .trim();
}

async function main(): Promise<void> {
  const db = createServiceClient();
  console.log(APPLY ? "APPLYING\n" : "DRY RUN (add --apply)\n");

  const { data, error } = await db
    .from("items")
    .select("id,title,status,planned_for,resolved_at,xp_awarded,goal_id,milestone_id,created_at")
    .eq("type", "todo")
    .not("planned_for", "is", null)
    .order("created_at", { ascending: true });
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as Row[];

  const groups = new Map<string, Row[]>();
  for (const r of rows) {
    const key = `${r.planned_for}|${titleKey(r.title)}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(r);
  }
  const dupes = [...groups.values()].filter((g) => g.length > 1);

  const { count: rowsBefore } = await db.from("items").select("id", { count: "exact", head: true });
  const xpBefore = rows.reduce((sum, r) => sum + (r.xp_awarded ?? 0), 0);
  const doneBefore = rows.filter((r) => r.status === "done").length;

  if (dupes.length === 0) {
    console.log("No duplicate day tasks. Nothing to do.");
    return;
  }

  console.log(`${dupes.length} duplicate group(s)\n`);
  let twins = 0;
  let xpRegrouped = 0;

  for (const group of dupes) {
    const [survivor, ...rest] = group; // `rows` is oldest-first, so the survivor is the first
    const groupXp = group.reduce((sum, r) => sum + (r.xp_awarded ?? 0), 0);
    const survivorXp = survivor.xp_awarded ?? 0;
    // BOTH copies were awarded (measured: 20+20, 15+15), because the award follows the
    // transition active -> done and the twin made that transition on its own. Deleting a
    // twin would therefore drop real XP from the user's totals, so the group's award is
    // consolidated onto the survivor instead: the row goes, the number stays.
    const consolidate = groupXp !== survivorXp;

    line(`${survivor.planned_for}  "${survivor.title.slice(0, 44)}"  ×${group.length}   xp ${groupXp}`);
    line(
      `  keep   ${survivor.id.slice(0, 8)} ${survivor.status} xp=${survivorXp} created ${survivor.created_at.slice(0, 16)}` +
        (consolidate ? `   → xp becomes ${groupXp} (the twin was awarded too)` : "")
    );
    for (const twin of rest) {
      line(`  remove ${twin.id.slice(0, 8)} ${twin.status} xp=${twin.xp_awarded ?? 0}`);
      twins++;
    }

    if (APPLY) {
      if (consolidate) {
        const { error: xpErr } = await db
          .from("items")
          .update({ xp_awarded: groupXp })
          .eq("id", survivor.id);
        if (xpErr) {
          line(`  ! could not consolidate XP (${xpErr.message}) — this group left alone`);
          twins -= rest.length;
          continue;
        }
        xpRegrouped += groupXp - survivorXp;
      }
      for (const twin of rest) {
        const { error: delErr } = await db.from("items").delete().eq("id", twin.id);
        if (delErr) {
          line(`  ! delete failed (${delErr.message}) — twin left in place`);
          twins--;
        }
      }
    }
  }

  if (!APPLY) {
    console.log(`\nWould remove ${twins} duplicate row(s) and keep ${dupes.length}.`);
    console.log(`Day done-count would go from ${doneBefore} to ${doneBefore - twins} (one task counted once).`);
    console.log(
      `XP: ${xpBefore} stays ${xpBefore}. The twins were awarded too, so their award moves onto the`,
    );
    console.log(`survivor of each pair — the duplicate ROW goes, your level does not move.`);
    return;
  }

  const { count: rowsAfter } = await db.from("items").select("id", { count: "exact", head: true });
  const { data: afterRows } = await db
    .from("items")
    .select("id,xp_awarded,status,planned_for,title,created_at")
    .eq("type", "todo")
    .not("planned_for", "is", null);
  const xpAfter = ((afterRows ?? []) as Row[]).reduce((sum, r) => sum + (r.xp_awarded ?? 0), 0);

  console.log(`\nremoved ${twins} duplicate row(s)`);
  console.log(`items: ${rowsBefore} → ${rowsAfter} (expected ${rowsBefore! - twins})`);
  console.log(`XP for day-planned todos: ${xpBefore} → ${xpAfter}${xpAfter === xpBefore ? " (unchanged)" : " ← CHANGED"}`);

  // Re-check for leftovers, so a partially failed pass is visible rather than assumed.
  const afterGroups = new Map<string, number>();
  for (const r of (afterRows ?? []) as Row[]) {
    const key = `${r.planned_for}|${titleKey(r.title)}`;
    afterGroups.set(key, (afterGroups.get(key) ?? 0) + 1);
  }
  const leftover = [...afterGroups.values()].filter((n) => n > 1).length;
  console.log(`duplicate groups remaining: ${leftover}`);

  if (rowsAfter !== rowsBefore! - twins || xpAfter !== xpBefore || leftover > 0) {
    console.error("The pass did not do exactly what it said it would — investigate.");
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
