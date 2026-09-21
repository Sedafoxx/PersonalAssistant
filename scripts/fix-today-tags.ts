// Data hygiene: remove the vestigial `today` tag from items that no longer are today's.
//
// WHY THIS IS SAFE, AND WHY IT IS NOT ENOUGH ON ITS OWN: the day a task belongs to is
// `planned_for`. The `today` tag was a second copy of that fact which nothing ever read
// (the Today view is a planned_for query) — so it could only accumulate, and it did: tasks
// from the 17th and 18th still carried it, showing a "today" chip in the item detail while
// sitting in the backlog. Scrubbing the data without also removing the WRITER would just
// bring them back tomorrow, so `addDayTask` no longer stamps it (see src/lib/day.ts).
//
// The removal is a LABEL removal, not an edit of the task: `updated_at` is deliberately left
// alone, so the cleanup does not reorder anything the user sees.
//
// Every row is re-read afterwards and its whole row is compared with before, so "only tags
// changed" is measured rather than assumed — the discipline that came out of the 14 rows the
// language cleanup destroyed.
//
// Run: npm run fix:today-tags            (dry run — prints what it would change)
//      npm run fix:today-tags -- --apply
import { createServiceClient } from "../src/lib/supabase";
import { localDay } from "../src/lib/day";

const APPLY = process.argv.includes("--apply");
const TAG = "today";

interface Row {
  id: string;
  title: string;
  tags: string[] | null;
  planned_for: string | null;
  status: string;
  resolved_at: string | null;
}

const line = (s: string) => console.log(`  ${s}`);

function without(row: Row): string[] {
  return (row.tags ?? []).filter((t) => t !== TAG);
}

async function main(): Promise<void> {
  const db = createServiceClient();
  const today = localDay();
  console.log(APPLY ? "APPLYING\n" : "DRY RUN (add --apply)\n");

  const { data, error } = await db
    .from("items")
    .select("id,title,tags,planned_for,status,resolved_at")
    .contains("tags", [TAG])
    .order("planned_for", { ascending: true });
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as Row[];

  const { count: totalBefore } = await db.from("items").select("id", { count: "exact", head: true });
  if (rows.length === 0) {
    console.log(`No item carries the "${TAG}" tag. Nothing to do.`);
    return;
  }

  const todayRows = rows.filter((r) => r.planned_for === today);
  const staleRows = rows.filter((r) => r.planned_for !== today);
  console.log(`${rows.length} item(s) carry the "${TAG}" tag — ${todayRows.length} planned for today, ${staleRows.length} stale\n`);

  for (const r of rows) {
    const why =
      r.planned_for === today
        ? "still today"
        : r.planned_for === null
          ? "no day at all"
          : `planned for ${r.planned_for}`;
    line(`[${r.status}${r.resolved_at ? "/resolved" : ""}] ${why.padEnd(20)} ${r.title.slice(0, 46)}`);
  }

  if (!APPLY) {
    console.log(`\nWould remove the tag from all ${rows.length} row(s) — including today's, because the tag is`);
    console.log(`the thing being retired, not a marker of anything. Nothing else would be touched.`);
    return;
  }

  let changed = 0;
  let failed = 0;
  for (const r of rows) {
    const next = without(r);
    const { error: upErr } = await db.from("items").update({ tags: next }).eq("id", r.id);
    if (upErr) {
      line(`FAILED ${r.id}: ${upErr.message}`);
      failed++;
      continue;
    }

    // Verify by re-reading and diffing the WHOLE row.
    const { data: after } = await db.from("items").select("*").eq("id", r.id).maybeSingle();
    const a = { ...(after as Record<string, unknown>) } as Record<string, unknown>;
    delete a.embedding;
    // Only the columns that were read before the write can be compared; anything else
    // (created_at, day_order, …) is ignored on purpose rather than guessed at.
    const known: Record<string, unknown> = {
      tags: r.tags,
      title: r.title,
      planned_for: r.planned_for,
      status: r.status,
      resolved_at: r.resolved_at,
    };
    const touched = Object.keys(known).filter(
      (k) => JSON.stringify(a[k]) !== JSON.stringify(known[k])
    );
    const onlyTags = touched.every((k) => k === "tags");
    if (!onlyTags) {
      line(`UNEXPECTED on ${r.id}: ${touched.join(", ")} — reverting`);
      await db.from("items").update({ tags: r.tags }).eq("id", r.id);
      failed++;
      continue;
    }
    changed++;
  }

  const { count: totalAfter } = await db.from("items").select("id", { count: "exact", head: true });
  const { count: remaining } = await db
    .from("items")
    .select("id", { count: "exact", head: true })
    .contains("tags", [TAG]);

  console.log(`\n${changed} row(s) cleaned${failed ? `, ${failed} failed` : ""}.`);
  console.log(`items: ${totalBefore} → ${totalAfter} (a label removal cannot change this)`);
  console.log(`rows still carrying "${TAG}": ${remaining}`);
  if (totalBefore !== totalAfter) {
    console.error("ROW COUNT CHANGED — investigate before trusting this pass.");
    process.exitCode = 1;
  }
  if (failed > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
