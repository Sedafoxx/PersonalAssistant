// Retire memory facts that are no longer true, with the reason recorded.
//
// The class of defect this is for: a PLAN stored as durable truth. "next_dish = Linsen-Dal" was
// written as `durable`, so it got no verify date, was never flagged as stale, and could be read
// back weeks later as if the dish were still pending — while `gekocht_zuletzt` in the same topic
// says it was eaten on 19.09. Same shape as the garlic failure: a snapshot wearing the clothes of
// a fact.
//
// Two things happen here, and the second is the one that matters:
//   1. the listed facts are RETIRED (status = superseded — nothing is deleted, the value stays in
//      history and the reason goes into the printed log);
//   2. every other PLAN-LIKE key in the same topic that is still live is REPORTED, so the class
//      of defect is visible instead of assumed fixed.
//
// The class itself is fixed in src/lib/day.ts + scripts/memory-fix-kitchen.ts: planning keys are
// now classified as `state` (they get a verify date and are labelled stale) rather than durable.
//
// Run: npm run memory:retire            (dry run — report only)
//      npm run memory:retire -- --apply
import { createServiceClient } from "../src/lib/supabase";
import { setFactStatus } from "../src/lib/memory";

const APPLY = process.argv.includes("--apply");

/** Facts to retire, each with the reason a human can check. */
const RETIRE: { topic: string; key: string; why: string }[] = [
  {
    topic: "Küche & Vorräte",
    key: "next_dish",
    why: "a plan stored as durable: 'Linsen-Dal' was cooked and eaten on 19.09 (see gekocht_zuletzt in the same topic), so the dish is not pending. A plan is state, not a durable truth.",
  },
];

/** Keys that describe a plan rather than a lasting truth — the class to watch. */
const PLAN_KEY = /^(next_dish|geplant|geplantes_essen|naechstes|nächstes|plan)/i;

const line = (s: string) => console.log(`  ${s}`);

function ageDays(iso: string | null | undefined): string {
  if (!iso) return "?";
  const days = Math.round((Date.now() - Date.parse(iso)) / 864e5);
  return days <= 0 ? "today" : `${days}d ago`;
}

async function main(): Promise<void> {
  const db = createServiceClient();
  console.log(APPLY ? "APPLYING\n" : "DRY RUN (add --apply)\n");

  const { data: topicRows, error: tErr } = await db.from("memory_topics").select("id,title");
  if (tErr) throw new Error(tErr.message);
  const topics = (topicRows ?? []) as { id: string; title: string }[];
  const byTitle = new Map(topics.map((t) => [t.title.toLowerCase(), t]));

  let retired = 0;

  for (const entry of RETIRE) {
    console.log(`1. "${entry.topic}" › ${entry.key}`);
    const topic = byTitle.get(entry.topic.toLowerCase());
    if (!topic) {
      line(`skip — no topic titled "${entry.topic}"`);
      continue;
    }
    const { data, error } = await db
      .from("memory_facts")
      .select("id,key,value,status,kind,verify_after,updated_at")
      .eq("topic_id", topic.id)
      .eq("key", entry.key)
      .eq("status", "active")
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) {
      line(`already retired (no active "${entry.key}")`);
      continue;
    }
    const fact = data as {
      id: string;
      key: string;
      value: string;
      kind: string;
      verify_after: string | null;
      updated_at: string;
    };
    line(`live: [${fact.kind}${fact.verify_after ? ` verify ${fact.verify_after.slice(0, 10)}` : " no verify date"}] "${fact.value.slice(0, 70)}" (${ageDays(fact.updated_at)})`);
    line(`why:  ${entry.why}`);

    if (APPLY) {
      await setFactStatus(fact.id, "superseded");
      const { data: after } = await db
        .from("memory_facts")
        .select("status,value")
        .eq("id", fact.id)
        .maybeSingle();
      const ok = (after as { status?: string } | null)?.status === "superseded";
      line(`retired: status=${(after as { status?: string } | null)?.status}, value kept (${ok ? "verified" : "UNEXPECTED"})`);
      if (!ok) process.exitCode = 1;
      else retired++;
    }
  }

  // --- the class, not just the instance ------------------------------------
  console.log("\n2. other plan-like keys still live (the class to watch):");
  const { data: planRows } = await db
    .from("memory_facts")
    .select("key,value,kind,verify_after,updated_at,topic_id")
    .eq("status", "active");
  const found: { topic: string; key: string; value: string; kind: string; verify: string | null; age: string }[] = [];
  for (const row of (planRows ?? []) as {
    key: string;
    value: string;
    kind: string;
    verify_after: string | null;
    updated_at: string;
    topic_id: string;
  }[]) {
    if (!PLAN_KEY.test(row.key)) continue;
    found.push({
      topic: topics.find((t) => t.id === row.topic_id)?.title ?? "?",
      key: row.key,
      value: row.value,
      kind: row.kind,
      verify: row.verify_after,
      age: ageDays(row.updated_at),
    });
  }
  if (found.length === 0) {
    line("none — every plan-like key is gone or already retired");
  }
  for (const f of found) {
    line(
      `${f.topic} › ${f.key} [${f.kind}${f.verify ? ` verify ${f.verify.slice(0, 10)}` : " NO verify date"}] "${f.value.slice(0, 60)}" (${f.age})${f.kind === "durable" ? "   ← should be state" : ""}`
    );
  }

  console.log(
    APPLY
      ? `\n${retired} fact(s) retired (kept in history, not deleted).`
      : "\nNothing was written."
  );
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
