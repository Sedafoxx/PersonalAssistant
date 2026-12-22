// THE PINNED FACT AND THE NEW NUMBER (2026-12-22) — the gym push day that vanished.
//
// Run: node --env-file=.env.local --import tsx scripts/memory-pinned-test.ts
//
// WHAT HAPPENED: chest_press sat in his Sport topic, PINNED (so the weights would always be in context) with
// "3×12 @ 30 kg". He finished a push day and reported 50 kg, 27,5 kg, 15 kg — four turns, four fact keys, all
// pinned. upsertFact returns early on a pinned fact WITHOUT writing the value, so every number was dropped,
// while the tool answered "ok" and she said "Aktualisiert — Brustpresse jetzt 9 Reps @ 50 kg."
//
// THE PROPERTIES UNDER TEST:
//   1. A pinned fact's VALUE is still not overwritten by a background writer (the extractor, a consolidation):
//      that is what the freeze is for, and it stays.
//   2. `remember_fact` — he just said the new number — DOES replace it, and the pin survives the update
//      (otherwise the fact silently drops out of the context floor).
//   3. When there is genuinely nothing to change, the tool says NOT CHANGED and names the stored value, so a
//      reply that reports an update is contradicting the result in front of it.
//
// The test borrows no live slot: its own topic + key, deleted in the cleanup.

import { createServiceClient } from "../src/lib/supabase";
import { getOrCreateTopic, upsertFact, getActiveFacts } from "../src/lib/memory";
import { executeTool } from "../src/lib/claude-tools";

const db = createServiceClient();
const unique = `pinnedtest-${Date.now()}`;
const TOPIC = `EvalPinned ${unique}`;
const KEY = `eval_press_${unique}`;

let passed = 0;
let failed = 0;

function check(name: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (ok) passed++;
  else failed++;
}

async function liveValue(): Promise<{ value: string; pinned: boolean } | null> {
  const topic = await getOrCreateTopic(TOPIC);
  const facts = await getActiveFacts(topic.id);
  const row = facts.find((f) => f.key === KEY);
  return row ? { value: row.value, pinned: row.pinned } : null;
}

async function cleanup(): Promise<void> {
  try {
    const { data: topics } = await db.from("memory_topics").select("id").ilike("slug", `%${unique}%`);
    for (const t of (topics ?? []) as { id: string }[]) {
      await db.from("memory_facts").delete().eq("topic_id", t.id);
      await db.from("memory_topics").delete().eq("id", t.id);
    }
  } catch {
    // best-effort
  }
}

async function main(): Promise<void> {
  await cleanup();

  // --- 0. the fixture: the fact as it was stored — pinned, an old value
  const seeded = await upsertFact({
    topic: TOPIC,
    key: KEY,
    value: "3×12 @ 30 kg",
    pinned: true,
    skipEmbedding: true,
    source: "test",
  });
  const first = await liveValue();
  check(
    "1a. the fixture is a PINNED fact with the old value",
    seeded.changed && first?.value === "3×12 @ 30 kg" && first.pinned === true,
    `value=${first?.value} pinned=${first?.pinned}`
  );

  // --- 1. a BACKGROUND write still cannot touch it
  const background = await upsertFact({
    topic: TOPIC,
    key: KEY,
    value: "8 Reps @ 40 kg",
    skipEmbedding: true,
    source: "extractor",
  });
  const afterBackground = await liveValue();
  check(
    "1b. an implicit write (extractor, consolidation) is still refused by the pin",
    background.changed === false && afterBackground?.value === "3×12 @ 30 kg",
    `changed=${background.changed} value=${afterBackground?.value}`
  );

  // --- 2. remember_fact — his own number — replaces it, and the pin survives
  const viaTool = await executeTool("remember_fact", {
    topic: TOPIC,
    key: KEY,
    value: "9 Reps @ 50 kg",
    pinned: true,
  });
  const afterTool = await liveValue();
  check(
    "2a. remember_fact supersedes the pinned value",
    afterTool?.value === "9 Reps @ 50 kg",
    `value=${afterTool?.value}`
  );
  check(
    "2b. and says so in the result, with the old and the new value",
    /Updated/.test(viaTool) && /3×12 @ 30 kg/.test(viaTool) && /9 Reps @ 50 kg/.test(viaTool),
    viaTool.slice(0, 140)
  );
  check(
    "2c. the pin survives the update — it stays in the context floor",
    afterTool?.pinned === true,
    `pinned=${afterTool?.pinned}`
  );

  // --- 3. nothing to change: the tool says NOT CHANGED, not "ok"
  const same = await executeTool("remember_fact", { topic: TOPIC, key: KEY, value: "9 Reps @ 50 kg" });
  check(
    "3a. an identical value comes back as NOT CHANGED with the stored value named",
    /^NOT CHANGED/.test(same) && /9 Reps @ 50 kg/.test(same),
    same.slice(0, 140)
  );

  // --- 4. the extractor path cannot be used to smuggle a pinned overwrite either
  const viaToolOther = await executeTool("remember_fact", {
    topic: TOPIC,
    key: KEY,
    value: "5 Reps @ 60 kg",
  });
  const afterOther = await liveValue();
  check(
    "4a. an update WITHOUT the pinned flag still keeps the fact pinned (the pin is inherited, not dropped)",
    viaToolOther.startsWith("Updated") && afterOther?.value === "5 Reps @ 60 kg" && afterOther.pinned === true,
    `value=${afterOther?.value} pinned=${afterOther?.pinned}`
  );

  // --- 5. a STATE fact can never be pinned (the pin is what froze the value in the first place)
  const stateRow = await upsertFact({
    topic: TOPIC,
    key: `eval_weight_${unique}`,
    value: "8 Reps @ 40 kg (22.12.)",
    pinned: true,
    skipEmbedding: true,
    source: "test",
  });
  check(
    "5a. a state fact (a dated measurement) is stored UNPINNED even when pinned:true is passed",
    stateRow.fact?.kind === "state" && stateRow.fact?.pinned === false,
    `kind=${stateRow.fact?.kind} pinned=${stateRow.fact?.pinned}`
  );

  await cleanup();
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

main().catch(async (err) => {
  console.error(err);
  await cleanup();
  process.exit(1);
});
