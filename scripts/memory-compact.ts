// Compact the memory: merge slots that are one truth under two names, and retire snapshots that no
// longer hold. Dry run by default — `--apply` is the only thing that changes anything.
//
// Run: npm run memory:compact            (shows what it would do)
//      npm run memory:compact -- --apply
//
// It prints the retrieval block size before and after, because the point of compacting is that the
// context stops being filled by things that are no longer true (688 active facts against a
// 2,600-character block on 2026-09-30).

import { getActiveFacts, retrieveMemory } from "../src/lib/memory";
import {
  activeFactCount,
  applyCompaction,
  planCompaction,
  recentCompactionRuns,
} from "../src/lib/memory-compact";

const APPLY = process.argv.includes("--apply");

function preview(text: string, max = 70): string {
  const one = text.replace(/\s+/g, " ").trim();
  return one.length > max ? `${one.slice(0, max)}…` : one;
}

async function main(): Promise<void> {
  const facts = await getActiveFacts();
  const before = await retrieveMemory("what is going on with his kitchen and his pantry");
  console.log(
    `active facts: ${facts.length} | retrieval block for a typical question: ${before.chars} chars ` +
      `(${before.facts} facts, fallback: ${before.usedFallback})`
  );

  const plan = planCompaction(facts);
  console.log(
    `\nplan: read ${plan.read} → kept ${plan.kept} | merge ${plan.merge.length} | retire ${plan.retire.length}` +
      ` | left alone on purpose ${plan.skipped.length}`
  );

  if (plan.merge.length) {
    console.log("\n--- one slot, one name ---");
    for (const m of plan.merge.slice(0, 15)) {
      console.log(`  ${m.key}: ${preview(m.value)}`);
      console.log(`      → kept the newer copy (${m.intoKey}); reason: ${m.reason}`);
    }
  }
  if (plan.retire.length) {
    console.log("\n--- snapshots that no longer hold ---");
    for (const r of plan.retire.slice(0, 25)) {
      console.log(`  ${r.key}: ${preview(r.value)}`);
      console.log(`      why: ${r.reason}`);
    }
  }
  if (plan.skipped.length) {
    const byWhy = new Map<string, number>();
    for (const s of plan.skipped) byWhy.set(s.why, (byWhy.get(s.why) ?? 0) + 1);
    console.log("\n--- deliberately left alone ---");
    for (const [why, n] of byWhy) console.log(`  ${n} row(s): ${why}`);
  }

  if (!APPLY) {
    console.log("\nDry run. Nothing changed. Add --apply to retire exactly the rows listed above.");
    return;
  }

  const runId = await applyCompaction(plan, "cli");
  const after = await retrieveMemory("what is going on with his kitchen and his pantry");
  const active = await activeFactCount();
  console.log(`\napplied — run ${runId}`);
  console.log(`active facts now: ${active} (was ${facts.length})`);
  console.log(`retrieval block now: ${after.chars} chars (was ${before.chars}), ${after.facts} facts`);

  const [latest] = await recentCompactionRuns(1);
  console.log(
    `ledger: read ${latest?.read_count}, kept ${latest?.kept}, merged ${latest?.merged}, retired ${latest?.retired}` +
      `${latest?.error ? `, ERROR: ${latest.error}` : ""}`
  );
  console.log("Nothing was deleted: retired rows keep status=superseded and the reason in source_ref.");
}

main().catch((err) => {
  console.error("memory:compact failed:", err);
  process.exitCode = 1;
});
