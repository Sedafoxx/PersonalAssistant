// THE SHORT-LIVED TIER (2026-12-23) — pinned.
//
// Run: node --env-file=.env.local --import tsx scripts/memory-shortlived-test.ts
//
// WHY: the store had only long-term facts. Everything the extractor saw per turn went in as `state` and
// stayed — "workout_heute = Push-Tag", "nächstes_gerät = Schulterpresse", "geraeteverfuegbarkeit = …" in the
// Sport topic, 584 active facts in all, cleaned by hand once. Those are true today and worthless tomorrow.
//
// `expires_at` is that tier. WHAT IS ASSERTED:
//   1. THE TTL ARITHMETIC — pure: "today" ends at the next 04:00 app-day boundary, the others are offsets.
//   2. A SHORT-LIVED FACT IS A STATE FACT AND NEVER PINNED, even when the caller pins it.
//   3. IT IS VISIBLE WHILE IT LASTS — getActiveFacts(), ephemeralFacts(), and the "Gerade jetzt" block in
//      the live context the model actually receives.
//   4. IT IS GONE AFTERWARDS — getActiveFacts() drops it the second it expires, and the compaction plan
//      retires it (the sweep reads activeFactsIncludingExpired, or it could never see the row it buries).
//   5. A CORRECTION INHERITS THE EXPIRY — "today" must not quietly become "forever" when the value changes.
//
// Everything lives in a topic of its own and is deleted in the cleanup.

import { createServiceClient } from "../src/lib/supabase";
import {
  activeFactsIncludingExpired,
  ephemeralFacts,
  expiresFor,
  getActiveFacts,
  getOrCreateTopic,
  isExpired,
  upsertFact,
} from "../src/lib/memory";
import { planCompaction } from "../src/lib/memory-compact";
import { buildAssistantContext } from "../src/lib/coach";

const db = createServiceClient();
const unique = `shortlived-${Date.now()}`;
const TOPIC = `EvalShortlived ${unique}`;

let passed = 0;
let failed = 0;

function check(name: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (ok) passed++;
  else failed++;
}

async function cleanup(): Promise<void> {
  try {
    const { data } = await db.from("memory_topics").select("id").ilike("slug", `%${unique}%`);
    for (const t of (data ?? []) as { id: string }[]) {
      await db.from("memory_facts").delete().eq("topic_id", t.id);
      await db.from("memory_topics").delete().eq("id", t.id);
    }
  } catch {
    // best-effort
  }
}

async function main(): Promise<void> {
  await cleanup();

  // --- 1. the TTL arithmetic (pure)
  const noon = new Date();
  noon.setHours(12, 0, 0, 0);
  const endOfDay = new Date(expiresFor("today", noon));
  check(
    "1a. 'today' ends at the next 04:00 app-day boundary",
    endOfDay.getHours() === 4 && endOfDay.getDate() === new Date(noon.getTime() + 864e5).getDate(),
    endOfDay.toISOString()
  );
  const day = new Date(expiresFor("24h", noon)).getTime() - noon.getTime();
  check("1b. '24h' is a plain offset", Math.abs(day - 864e5) < 1000, `${Math.round(day / 3600e3)}h`);
  check(
    "1c. isExpired: a long-term fact never, a past expiry always, a future one not yet",
    isExpired({ expires_at: null }) === false &&
      isExpired({ expires_at: new Date(Date.now() - 60_000).toISOString() }) === true &&
      isExpired({ expires_at: new Date(Date.now() + 60_000).toISOString() }) === false
  );

  // --- 2. a short-lived fact is state and never pinned
  const live = await upsertFact({
    topic: TOPIC,
    key: `kuchen_${unique}`,
    value: "Der Kuchen ist seit 14:10 im Ofen (30 Minuten).",
    pinned: true, // asked for — must be refused
    expiresAt: expiresFor("today"),
    skipEmbedding: true,
    source: "test",
  });
  check(
    "2a. kind=state, pinned=false, expires_at set — even though pinned:true was passed",
    live.fact?.kind === "state" && live.fact?.pinned === false && !!live.fact?.expires_at,
    `kind=${live.fact?.kind} pinned=${live.fact?.pinned} expires=${live.fact?.expires_at?.slice(11, 16)}`
  );

  // --- 3. visible while it lasts — in the store AND in the model's context
  const topic = await getOrCreateTopic(TOPIC);
  const active = await getActiveFacts(topic.id);
  const shortLived = await ephemeralFacts();
  check(
    "3a. it is active and it is in the short-term list while its time has not come",
    active.some((f) => f.key === `kuchen_${unique}`) && shortLived.some((f) => f.key === `kuchen_${unique}`),
    `${active.length} active in the topic`
  );
  const ctx = await buildAssistantContext({ intent: "was ist mit dem kuchen" });
  check(
    "3b. the live context carries it in the 'Gerade jetzt' block",
    ctx.includes("## Gerade jetzt") && ctx.includes(`kuchen_${unique}`),
    `context ${ctx.length} chars`
  );

  // --- 4. gone the moment it expires
  const expiredAt = new Date(Date.now() - 60_000).toISOString();
  await db.from("memory_facts").update({ expires_at: expiredAt }).eq("id", live.fact?.id as string);
  const topicAfter = await getOrCreateTopic(TOPIC);
  const activeAfter = await getActiveFacts(topicAfter.id);
  const shortAfter = await ephemeralFacts();
  check(
    "4a. getActiveFacts() and ephemeralFacts() stop returning it",
    !activeAfter.some((f) => f.key === `kuchen_${unique}`) && !shortAfter.some((f) => f.key === `kuchen_${unique}`)
  );
  const raw = await activeFactsIncludingExpired();
  const rawRow = raw.find((f) => f.key === `kuchen_${unique}`);
  check(
    "4b. the row is still there for the sweep (activeFactsIncludingExpired)",
    !!rawRow,
    rawRow ? `expires ${rawRow.expires_at?.slice(11, 16)}` : "missing"
  );
  const plan = planCompaction(raw);
  check(
    "4c. the compaction plan retires it by expiry, with a reason that says so",
    plan.retire.some((r) => r.id === live.fact?.id && /short-lived fact, expired/.test(r.reason)),
    plan.retire.find((r) => r.id === live.fact?.id)?.reason ?? "not in the plan"
  );

  // --- 5. a correction inherits the expiry
  const stillLive = await upsertFact({
    topic: TOPIC,
    key: `zug_${unique}`,
    value: "Zug 17:40 nach Linz",
    expiresAt: expiresFor("today"),
    skipEmbedding: true,
    source: "test",
  });
  const corrected = await upsertFact({
    topic: TOPIC,
    key: `zug_${unique}`,
    value: "Zug 17:52 nach Linz",
    skipEmbedding: true,
    source: "test",
  });
  check(
    "5a. a new value without an expiry keeps the one the fact already had",
    corrected.changed && corrected.fact?.value === "Zug 17:52 nach Linz" && corrected.fact?.expires_at === stillLive.fact?.expires_at,
    `expires ${corrected.fact?.expires_at?.slice(11, 16)}`
  );
  const madeLong = await upsertFact({
    topic: TOPIC,
    key: `zug_${unique}`,
    value: "Zug 17:52 nach Linz",
    expiresAt: null,
    skipEmbedding: true,
    source: "test",
  });
  check(
    "5b. expiresAt:null makes it long-term again",
    madeLong.fact?.expires_at === null,
    `expires=${madeLong.fact?.expires_at}`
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
