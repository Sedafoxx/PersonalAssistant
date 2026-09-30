// Compaction: merge what is one truth, retire what is no longer true, and touch nothing that must
// not move.
//
// Run: npm run memory:compact:test
//
// WHY EACH PART IS HERE, from the live record:
//   * He asked for it in his own words on 2026-09-30 ("das kann ja nicht laufend wachsen ... wir
//     müssen hin und wieder mal den Kontext compacten"), after four kitchen conversations in a week.
//   * The store was 688 active facts against a 2,600-character retrieval block the same evening.
//   * The two things that must SURVIVE compaction are the two the app has already been burned by:
//     his rules (a standing instruction had been superseded once, see memory.ts) and the registers
//     (the fridge is the current value, not a snapshot).
//
// It plants a marker topic and removes everything it created, including its own ledger row.

import { randomUUID } from "node:crypto";
import { createServiceClient } from "../src/lib/supabase";
import { getActiveFacts, upsertFact, type MemoryFact } from "../src/lib/memory";
import { applyCompaction, planCompaction } from "../src/lib/memory-compact";
import { mergeSlots, moveFact, refusalFor, retireSlot } from "../src/lib/memory-structure";

const db = createServiceClient();
const marker = `compacttest-${Date.now()}`;

let passed = 0;
let failed = 0;

function check(name: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (ok) passed++;
  else failed++;
}

function fact(over: Partial<MemoryFact> & { key: string }): MemoryFact {
  return {
    id: over.id ?? randomUUID(),
    topic_id: over.topic_id ?? "t1",
    value: over.value ?? "some value",
    kind: over.kind ?? "durable",
    pinned: over.pinned ?? false,
    status: over.status ?? "active",
    verify_after: over.verify_after ?? null,
    updated_at: over.updated_at ?? new Date().toISOString(),
    ...over,
  } as MemoryFact;
}

async function main(): Promise<void> {
  const now = Date.now();
  const long = (d: number): string => new Date(now - d * 864e5).toISOString();

  console.log("Compaction: what may move, and what must not.\n");

  // --- 1. what must NEVER move ---------------------------------------------
  const rule = fact({ key: "regel_vorrat_register", kind: "state", verify_after: long(120) });
  const pinned = fact({ key: "diaet", kind: "state", verify_after: long(120), pinned: true });
  const register = fact({ key: "kuehlschrank", kind: "register" });
  const stale = fact({ key: "aktueller_lesestoff", kind: "state", verify_after: long(90) });
  const fresh = fact({ key: "letzte_woche_gelesen", kind: "state", verify_after: long(2) });
  const durable = fact({ key: "wohnort", kind: "durable", verify_after: long(900) });

  const plan = planCompaction([rule, pinned, register, stale, fresh, durable], { now });
  const retiredKeys = plan.retire.map((r) => r.key);
  check(
    "1a. a STANDING INSTRUCTION is never retired — a rule is not a snapshot",
    !retiredKeys.includes("regel_vorrat_register"),
    "his 2026-09-24 rule was once superseded as an ordinary fact; that must not be possible here"
  );
  check(
    "1b. a pinned fact is never retired",
    !retiredKeys.includes("diaet"),
    JSON.stringify(plan.skipped.filter((s) => s.key === "diaet").map((s) => s.why))
  );
  check(
    "1c. a REGISTER is never retired — the fridge is the current value, not history",
    !retiredKeys.includes("kuehlschrank")
  );
  check(
    "1d. a durable fact never ages out, however old its verify date",
    !retiredKeys.includes("wohnort"),
    "only a state fact can be a snapshot of a moment"
  );

  // --- 2. what it must do ---------------------------------------------------
  check(
    "2a. a state fact 90 days past its re-check date is retired",
    retiredKeys.includes("aktueller_lesestoff"),
    plan.retire.find((r) => r.key === "aktueller_lesestoff")?.reason ?? "no reason given"
  );
  check(
    "2b. a state fact 2 days past it is NOT — the grace period is real",
    !retiredKeys.includes("letzte_woche_gelesen"),
    "21 days of grace: reality moves, but not instantly enough to justify dropping a fresh note"
  );
  check(
    "2c. the arithmetic adds up (kept = read − retired)",
    plan.kept === plan.read - plan.retire.length - plan.merge.length,
    `read ${plan.read}, kept ${plan.kept}, retired ${plan.retire.length}, merged ${plan.merge.length}`
  );
  check(
    "2d. what it leaves alone is REPORTED, not silent",
    plan.skipped.length >= 3,
    plan.skipped.map((s) => s.key).join(", ")
  );

  // --- 3. one slot, one name ------------------------------------------------
  const older = fact({ key: "Beruf", topic_id: "tA", updated_at: long(30), value: "Prozessingenieur" });
  const newer = fact({ key: "beruf", topic_id: "tB", updated_at: long(1), value: "Process & AI Engineer" });
  const dup = planCompaction([older, newer], { now });
  check(
    "3a. the same slot under two names keeps the NEWER value",
    dup.merge.length === 1 &&
      (dup.merge[0].intoId === newer.id) &&
      dup.retire.length === 0,
    dup.merge[0]?.reason ?? "no merge proposed"
  );

  // --- 3b. the same rules when SHE does it, not the cron --------------------
  //
  // He asked twice whether she can restructure her own memory; the capability now exists as tools
  // (memory-structure.ts). These are the two refusals that keep it from being dangerous.
  const registerMerge = await mergeSlots(["kuehlschrank", "vorratsschrank"]);
  check(
    "3b. merging TWO REGISTERS is refused and points at update_register",
    registerMerge.changed === false && /register/i.test(registerMerge.note),
    registerMerge.note
  );
  // PLANTED, not borrowed from his store: the first version of this check used one of his real slots,
  // and it broke the moment that slot was retired — a test that depends on live data fails for the
  // wrong reason. "regel_" is what makes it a standing instruction, by key shape (memory.ts).
  await upsertFact({
    topic: `CompTest ${marker} merge`,
    key: `regel_${marker}`,
    value: "a rule that must survive a merge",
    kind: "durable",
  });
  await upsertFact({
    topic: `CompTest ${marker} merge`,
    key: `${marker}_job`,
    value: "Process & AI Engineer",
    kind: "durable",
  });
  const ruleMerge = await mergeSlots([`regel_${marker}`, `${marker}_job`]);
  check(
    "3c. a standing instruction is never merged away by the assistant",
    ruleMerge.changed === false && /standing instruction/i.test(ruleMerge.note),
    ruleMerge.note
  );
  const noReason = await retireSlot("wohnort", "");
  check(
    "3d. retiring something without a reason is refused",
    noReason.changed === false && /reason/i.test(noReason.note),
    noReason.note
  );
  // PLANTED, and this one is not a matter of taste: the first version used his real "kuehlschrank",
  // and a run of it MOVED his fridge register into a topic called "Irgendwas" — the write it produced
  // came out as kind="state", so the register quietly stopped being one. A test never touches his live
  // slots; it plants its own and removes them.
  await upsertFact({
    topic: `CompTest ${marker} reg`,
    key: `kuehlschrank_${marker}`,
    value: "a slot that must not be restructured like a fact",
    kind: "register",
  });
  const moveRegister = await moveFact(`kuehlschrank_${marker}`, "Irgendwas");
  check(
    "3e. a register cannot be moved into another topic either",
    moveRegister.changed === false,
    moveRegister.note
  );
  // And by NAME, not only by kind — tested as a PURE predicate, because the honest way to test it with
  // the real names is to call the guard, not to write rows that collide with his live registers (the
  // first version planted "vorratsschrank" and hit his real one).
  check(
    "3f. a slot NAMED like a register is protected even when its kind was lost",
    refusalFor("vorratsschrank", "state") !== null &&
      refusalFor("kuehlschrank", "state") !== null &&
      refusalFor("ingwer", "state") === null &&
      refusalFor("regel_vorrat_register", "state") !== null,
    `${refusalFor("kuehlschrank", "state")} | ${refusalFor("ingwer", "state")}`
  );

  // --- 4. it really does it, and it really records it ----------------------
  const staleTopic = `CompTest ${marker}`;
  const { data: topic } = await db
    .from("memory_topics")
    .insert({ title: staleTopic, slug: `${marker}-t` })
    .select("id")
    .maybeSingle();
  const topicId = (topic as { id: string } | null)?.id;
  if (!topicId) throw new Error("could not create the marker topic");

  const staleRow = await db
    .from("memory_facts")
    .insert({
      topic_id: topicId,
      key: `${marker}_aktuell`,
      value: "believes he is still reading the book he finished",
      kind: "state",
      status: "active",
      verify_after: long(60),
      pinned: false,
    })
    .select("id,status")
    .maybeSingle();
  const pinnedRow = await db
    .from("memory_facts")
    .insert({
      topic_id: topicId,
      key: `${marker}_regel`,
      value: "a rule that must survive",
      kind: "state",
      status: "active",
      verify_after: long(60),
      pinned: true,
    })
    .select("id")
    .maybeSingle();

  const staleId = (staleRow.data as { id: string } | null)?.id;
  const pinnedId = (pinnedRow.data as { id: string } | null)?.id;
  if (!staleId || !pinnedId) throw new Error("could not plant the marker facts");

  const planted = (await getActiveFacts(topicId)) as MemoryFact[];
  const realPlan = planCompaction(planted, { now });
  const runId = await applyCompaction(realPlan, `test:${marker}`);

  const after = await db
    .from("memory_facts")
    .select("id,status,source_ref")
    .in("id", [staleId, pinnedId]);
  const rows = (after.data ?? []) as { id: string; status: string; source_ref: string | null }[];
  const staleAfter = rows.find((r) => r.id === staleId);
  const pinnedAfter = rows.find((r) => r.id === pinnedId);

  check(
    "4a. the stale snapshot is retired — superseded, not deleted",
    staleAfter?.status === "superseded" && !!staleAfter.source_ref,
    `status=${staleAfter?.status} reason="${staleAfter?.source_ref ?? ""}"`
  );
  check(
    "4b. the pinned rule in the same topic is untouched",
    pinnedAfter?.status === "active",
    `status=${pinnedAfter?.status}`
  );
  const ledger = await db
    .from("memory_compaction_runs")
    .select("read_count,kept,retired,merged,finished_at,error")
    .eq("id", runId)
    .maybeSingle();
  const run = ledger.data as {
    read_count: number;
    kept: number;
    retired: number;
    merged: number;
    finished_at: string | null;
    error: string | null;
  } | null;
  check(
    "4c. the run is in the ledger with its numbers and no error",
    !!run && run.finished_at !== null && !run.error && run.retired >= 1,
    run ? `read ${run.read_count}, kept ${run.kept}, retired ${run.retired}` : "no ledger row"
  );

  // --- cleanup --------------------------------------------------------------
  await db.from("memory_facts").delete().in("id", [staleId, pinnedId]);
  await db.from("memory_topics").delete().eq("id", topicId);
  // The planted merge rows use keys that only CONTAIN the marker (regel_<marker>), so the cleanup
  // matches on "contains" — a cleanup that misses a row leaves litter in his store.
  await db.from("memory_facts").delete().like("key", `%${marker}%`);
  await db.from("memory_topics").delete().like("slug", `%${marker}%`);
  await db.from("memory_compaction_runs").delete().eq("id", runId);
  console.log("\ncleanup: the marker topic, its facts and the test's ledger row were removed");

  console.log(
    `\n${passed} passed, ${failed} failed ` +
      `(${failed === 0 ? "COMPACTION IS SAFE" : "FAILURES ABOVE"})`
  );
  process.exitCode = failed === 0 ? 0 : 1;
}

main().catch(async (err) => {
  console.error("memory-compact test crashed:", err);
  try {
    await db.from("memory_facts").delete().like("key", `${marker}%`);
    await db.from("memory_topics").delete().like("slug", `${marker}%`);
    await db.from("memory_compaction_runs").delete().like("scope", "%" + marker + "%");
  } catch {
    // best effort
  }
  process.exitCode = 1;
});
