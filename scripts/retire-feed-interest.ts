// Retire ONE feed area: active=false. The row, its queries and its evidence stay — exactly the
// operation deriveInterests() performs on its own, "deactivate, never delete".
//
// Built 2026-09-24 for "Self-Development and Productivity Systems", the umbrella the deriver
// produced once. The prompt and the code both ban that label now, so the row is no longer returned
// by any derivation and the hysteresis would have retired it on the NEXT run anyway (it was already
// at 1 miss). This moves the system's own decision a run earlier so the area cannot keep pulling
// generic self-help in the meantime — it is not a new policy.
//
// It prints what will leave the pool before it writes anything, and reads the row back afterwards.
// Dry run by default.
//
// Run: npm run feed:retire -- --slug <slug> [--reason "<why>"] [--apply]

import { createServiceClient } from "../src/lib/supabase";

interface InterestRow {
  id: string;
  slug: string | null;
  text: string;
  kind: string;
  active: boolean;
  miss_count: number | null;
  evidence: string | null;
}

function flag(name: string): string {
  const i = process.argv.indexOf(name);
  return i >= 0 ? (process.argv[i + 1] ?? "") : "";
}

async function main(): Promise<void> {
  const slug = flag("--slug");
  const reason = flag("--reason") || "(no reason given)";
  const apply = process.argv.includes("--apply");

  if (!slug) {
    console.error('usage: --slug <slug> [--reason "<why>"] [--apply]');
    process.exit(1);
  }

  const db = createServiceClient();
  const { data, error } = await db
    .from("feed_interests")
    .select("id,slug,text,kind,active,miss_count,evidence")
    .eq("slug", slug);
  if (error) {
    console.error(`read failed: ${error.message}`);
    process.exit(1);
  }
  const rows = (data ?? []) as InterestRow[];
  if (!rows.length) {
    console.error(`no feed_interests row has slug "${slug}"`);
    process.exit(1);
  }

  const row = rows[0];
  console.log(`[${row.kind}] ${row.text}`);
  console.log(`  slug=${row.slug} active=${row.active} misses=${row.miss_count ?? 0}`);
  console.log(`  reason: ${reason}`);

  if (!row.active) {
    console.log("\nAlready retired — nothing to do.");
    return;
  }

  // What actually leaves the pool, item by item: a retirement that reports a number is not a
  // report. This is the same bar the feed shows (status new, score >= 3).
  const { data: itemRows } = await db
    .from("feed_items")
    .select("title,kind,score,status")
    .eq("matched_interest_id", row.id);
  const items = (itemRows ?? []) as {
    title: string;
    kind: string;
    score: number | null;
    status: string;
  }[];
  const atBar = items.filter((i) => i.status === "new" && (i.score ?? 0) >= 3);
  console.log(
    `\n${items.length} item(s) point at this area; ${atBar.length} are above the bar today ` +
      `and will leave the scrollable pool:`
  );
  for (const i of atBar) console.log(`    [${i.kind} ${i.score ?? "?"}] ${i.title.slice(0, 84)}`);

  if (!apply) {
    console.log("\nDry run: nothing written. Add --apply to retire it.");
    return;
  }

  const { error: upErr } = await db
    .from("feed_interests")
    .update({ active: false, updated_at: new Date().toISOString() })
    .eq("id", row.id);
  if (upErr) {
    console.error(`write failed: ${upErr.message}`);
    process.exit(1);
  }

  const { data: after } = await db
    .from("feed_interests")
    .select("active")
    .eq("id", row.id)
    .maybeSingle();
  const active = (after as { active: boolean } | null)?.active;
  console.log(
    active === false
      ? "\nVerified: active=false (the row and its evidence are kept, getInterests() hides it)."
      : `\nFAILED the read-back: active=${active}`
  );
  if (active !== false) process.exit(1);
}

main().catch((err) => {
  console.error("retire-feed-interest crashed:", err);
  process.exit(1);
});
