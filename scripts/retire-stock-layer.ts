// Retire the layer of stock memories that the registers replaced — the 109 slots that each described
// ONE item as its own fact (`onions = in stock`, `garlic = none left`), while the register holds what
// he actually has. Two of them contradicted the register outright.
//
// Dry run by default; `--apply` is the only thing that changes anything. What it KEEPS is printed too,
// because a cleanup that does not show its refusals is a cleanup nobody can check.
//
// Run: npm run memory:stock-layer           (shows the plan)
//      npm run memory:stock-layer -- --apply
//
// Nothing is deleted: retired rows keep status=superseded and the reason in source_ref.

import { activeFactCount } from "../src/lib/memory-compact";
import { applyStockLayerCleanup, planStockLayerCleanup } from "../src/lib/memory-structure";

const APPLY = process.argv.includes("--apply");

function preview(text: string, max = 60): string {
  const one = text.replace(/\s+/g, " ").trim();
  return one.length > max ? `${one.slice(0, max)}…` : one;
}

async function main(): Promise<void> {
  const before = await activeFactCount();
  const plan = await planStockLayerCleanup();

  console.log(`active facts: ${before} | of ${plan.read} read`);
  console.log(`\nretire ${plan.retire.length} stock slot(s) — the register owns what he has:`);
  for (const r of plan.retire) {
    console.log(`  ${r.key} = ${preview(r.value)}   [${r.topic}]`);
  }

  console.log(`\nkeep ${plan.keep.length} slot(s) that merely LOOK like stock:`);
  const byWhy = new Map<string, string[]>();
  for (const k of plan.keep) {
    const list = byWhy.get(k.why) ?? [];
    list.push(`${k.key} = ${preview(k.value)}`);
    byWhy.set(k.why, list);
  }
  for (const [why, rows] of byWhy) {
    console.log(`  ${why} (${rows.length})`);
    for (const r of rows.slice(0, 6)) console.log(`     - ${r}`);
    if (rows.length > 6) console.log(`     … and ${rows.length - 6} more`);
  }

  if (!APPLY) {
    console.log("\nDry run. Nothing changed. Add --apply to retire exactly the rows listed above.");
    return;
  }

  const runId = await applyStockLayerCleanup(plan);
  const after = await activeFactCount();
  console.log(`\napplied — run ${runId}`);
  console.log(`active facts: ${before} → ${after} (${plan.retire.length} retired, none deleted)`);
}

main().catch((err) => {
  console.error("memory:stock-layer failed:", err);
  process.exitCode = 1;
});
