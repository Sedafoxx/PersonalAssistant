// DOES THE NAMED-ACCOUNT SOURCE PRODUCE ITEMS THAT SURVIVE THE GATE?
//
// (2026-10-06) The lesson this file exists to obey: the keyword source "ran" for its entire life and stored
// nothing, because it was best-effort and silent, and the validator is a SEPARATE step that can kill an item
// after the source returned it. So the source is checked twice — it must return candidates, AND those must
// pass validate(), the same gate every discovered item passes.
//
// Run: node --env-file=.env.local --import tsx scripts/_probe-bsky-source.ts

import { blueskyAccountCandidates } from "../src/lib/bluesky-accounts";
import { validate } from "../src/lib/feed-sources";

async function main(): Promise<void> {
  const candidates = await blueskyAccountCandidates(10);
  console.log(`the source returned ${candidates.length} candidate(s)\n`);

  const byCreator = new Map<string, number>();
  for (const c of candidates) byCreator.set(c.creator ?? "?", (byCreator.get(c.creator ?? "?") ?? 0) + 1);
  for (const [handle, count] of [...byCreator.entries()].sort((a, b) => b[1] - a[1])) {
    console.log(`  ${handle.padEnd(26)} ${count} post(s)`);
  }

  // The gate, on a sample: if these fail, the source would contribute nothing no matter how many it finds.
  const sample = candidates.slice(0, 6);
  console.log("\nvalidate() on the first six:");
  let passed = 0;
  for (const c of sample) {
    const ok = await validate({ ...c });
    if (ok) passed++;
    console.log(`  ${ok ? "PASS" : "FAIL"}  ${c.creator}: ${c.title.slice(0, 60)}`);
  }
  console.log(`\n${passed} of ${sample.length} would be stored.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
