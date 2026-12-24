// "ALL ACTIVE FACTS" MUST MEAN ALL OF THEM (2026-12-05).
//
// The bug this pins, found while diagnosing the gym conversation: `getActiveFacts()` asked for every active fact with no
// limit, PostgREST capped the answer at 1,000 rows, and NOTHING said so. His memory holds 2,296. Everything built on
// that function — the nightly review, consolidation, the slot vocabulary the extractor reuses — was reasoning about
// less than half of what she knows, and the missing half is the older part of every big topic.
//
// Three properties, each of which the truncated version failed or could have failed:
//   1. the count matches the database's own count (the direct symptom);
//   2. no row appears twice (paging over a NON-UNIQUE sort order repeats and skips — the subtler half);
//   3. a pinned fact is in the result (they sort first, so if the first page were all that arrived, they would be too —
//      this one stays true either way, and is here so a future rewrite cannot quietly reorder the query).
//
// Run: npm run memory:paging:test

import { createServiceClient } from "../src/lib/supabase";
import { getActiveFacts } from "../src/lib/memory";

let passed = 0;
let failed = 0;

function check(name: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (ok) passed++;
  else failed++;
}

async function main(): Promise<void> {
  const db = createServiceClient();
  // NOT EXPIRED (2026-12-24): since the short-lived tier (2026-12-23) getActiveFacts() hides a fact whose
  // expires_at has passed while its row is still `status='active'` until the nightly compaction buries it. The
  // count here has to ask the same question, or the test fails the morning after any `today`-fact was written —
  // measured 585 of 594, the nine being yesterday's short-lived rows.
  const nowIso = new Date().toISOString();
  const { count, error } = await db
    .from("memory_facts")
    .select("id", { count: "exact", head: true })
    .eq("status", "active")
    .or(`expires_at.is.null,expires_at.gt.${nowIso}`);
  if (error) throw new Error(error.message);
  const expected = count ?? 0;

  const facts = await getActiveFacts();
  check(
    "1. getActiveFacts returns EVERY active fact, not the API's first page",
    facts.length === expected,
    `${facts.length} of ${expected}${expected > 1000 ? " — over one page, so this is the real test" : " (fewer than one page: cannot prove pagination on this database)"}`
  );

  const ids = facts.map((f) => f.id);
  const duplicates = ids.length - new Set(ids).size;
  check(
    "2. …and no row twice (paging over a non-unique sort order repeats and skips rows)",
    duplicates === 0,
    duplicates ? `${duplicates} duplicate id(s)` : `${ids.length} unique id(s)`
  );

  const pinnedCount = facts.filter((f) => f.pinned).length;
  const pinnedFirst = facts.findIndex((f) => f.pinned) === 0 || pinnedCount === 0;
  check(
    "3. a pinned fact still sorts first (the order survives the page boundary)",
    pinnedFirst,
    `${pinnedCount} pinned fact(s)`
  );

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error("pagination test crashed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
