// A READ-ONLY look at the feed: which areas are live, what each one fetched, and which items in
// the pool are ORPHANS — items whose area no longer exists in the active set.
//
// Written 2026-09-24 for the tennis/pickleball case. The answer to "why am I seeing this?" was
// "because the interest that fetched it was retired weeks ago and nothing ever took the item out
// of the pool", and there was no way to see that from the app. This prints it.
//
// It writes NOTHING. Run: npm run feed:audit

import { createServiceClient } from "../src/lib/supabase";

const MIN_SCORE = 3;
const EXAMPLES = 5;
const LIVE_EXAMPLES = 3;

interface InterestRow {
  id: string;
  slug: string | null;
  text: string;
  kind: string;
  source: string;
  active: boolean;
  weight: number | null;
  miss_count: number | null;
}

interface ItemRow {
  id: string;
  title: string;
  kind: string;
  score: number | null;
  status: string;
  matched_interest_id: string | null;
}

async function main(): Promise<void> {
  const db = createServiceClient();

  const [interestRes, itemRes] = await Promise.all([
    db
      .from("feed_interests")
      .select("id,slug,text,kind,source,active,weight,miss_count")
      .order("active", { ascending: false }),
    db.from("feed_items").select("id,title,kind,score,status,matched_interest_id"),
  ]);

  const interests = (interestRes.data ?? []) as InterestRow[];
  const items = (itemRes.data ?? []) as ItemRow[];
  const byId = new Map(interests.map((i) => [i.id, i]));

  // --- the areas, live and gone, each with what it actually fetched ----------
  const live = interests.filter((i) => i.active);
  console.log(
    `=== AREAS (${live.length} live of ${interests.length} row(s)) ` + "=".repeat(20)
  );
  for (const i of interests) {
    const mine = items.filter((it) => it.matched_interest_id === i.id);
    const atBar = mine.filter((it) => it.status === "new" && (it.score ?? 0) >= MIN_SCORE);
    console.log(
      `${i.active ? "LIVE" : "gone"}  [${i.kind}] ${i.text}\n` +
        `      slug=${i.slug ?? "(none)"} source=${i.source} weight=${i.weight ?? "?"} ` +
        `misses=${i.miss_count ?? 0} — ${mine.length} item(s), ${atBar.length} above ${MIN_SCORE}`
    );
    // For a LIVE area, the titles are the whole answer to "what is this area actually putting in
    // front of me?" — a count of 4 says nothing, "4 motivational videos" says everything.
    if (i.active) {
      for (const it of atBar.slice(0, LIVE_EXAMPLES)) {
        console.log(`        [${it.kind} ${it.score ?? "?"}] ${it.title.slice(0, 84)}`);
      }
    }
  }

  // --- the pool, and how much of it is an orphan ----------------------------
  const atBar = items.filter((it) => it.status === "new" && (it.score ?? 0) >= MIN_SCORE);
  const isLive = (it: ItemRow): boolean => {
    const row = it.matched_interest_id ? byId.get(it.matched_interest_id) : undefined;
    return !!row?.active;
  };
  const orphaned = atBar.filter((it) => !isLive(it));

  console.log(`\n=== POOL (status new, score >= ${MIN_SCORE}) ${"=".repeat(24)}`);
  console.log(
    `${atBar.length} item(s) above the bar; ${atBar.length - orphaned.length} live, ` +
      `${orphaned.length} orphaned (their area is retired or was never in the active set).`
  );

  const groups = new Map<string, ItemRow[]>();
  for (const it of orphaned) {
    const row = it.matched_interest_id ? byId.get(it.matched_interest_id) : undefined;
    const key = row
      ? `${row.text}${row.active ? "" : " (retired)"}`
      : "(no interest at all)";
    const list = groups.get(key) ?? [];
    list.push(it);
    groups.set(key, list);
  }
  const sorted = [...groups.entries()].sort((a, b) => b[1].length - a[1].length);
  if (!sorted.length) console.log("No orphans: every item above the bar belongs to a live area.");
  for (const [key, list] of sorted) {
    console.log(`\n${list.length} orphan(s) from ${key}:`);
    for (const it of list.slice(0, EXAMPLES)) {
      console.log(`    [${it.kind} ${it.score ?? "?"}] ${it.title.slice(0, 90)}`);
    }
    if (list.length > EXAMPLES) console.log(`    …and ${list.length - EXAMPLES} more`);
  }

  // --- what the areas he keeps are actually looking for ---------------------
  console.log(`\n=== QUERIES OF THE LIVE AREAS ${"=".repeat(30)}`);
  for (const i of live) {
    console.log(`[${i.kind}] ${i.text}`);
  }
}

main().catch((err) => {
  console.error("feed audit crashed:", err);
  process.exit(1);
});
