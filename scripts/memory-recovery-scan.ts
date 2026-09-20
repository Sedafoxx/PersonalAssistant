// READ-ONLY scan: what, if anything, still survives of the facts that my
// cleanup script destroyed on 2026-09-20.
//
// WHAT HAPPENED (so this file is not archaeology):
//   `cleanup-language.ts` merged the topic "Küche" into "Küche & Vorräte" by
//   UPDATE memory_facts SET topic_id = <survivor> WHERE topic_id = <from>,
//   then DELETE FROM memory_topics WHERE id = <from>.
//   The unique partial index memory_facts_active_key (topic_id, key_norm)
//   WHERE status = 'active' rejected the UPDATE for every key that already had
//   a live fact in the target topic. The script did not look at the error, so it
//   deleted the topic anyway and `on delete cascade` took the facts with it.
//
// The fact count is the proof: 774 rows before, 760 after. A MOVE cannot change
// the count. Every difference is a row that no longer exists anywhere.
//
// This script writes nothing. It answers one question — is any of it
// recoverable, and from where:
//   memory_facts    rows in ANY topic, any status (the same claim often exists
//                   under a second key, and superseded rows keep old values)
//   coach_memory    the pre-0018 store, 552 rows, read-only, never pruned
//   chat_messages   every turn is persisted, so his own corrections and the
//                   assistant's proposals are in the transcript verbatim
//   memory_reviews  the nightly observations (jsonb)
//   topics          the summaries are generated FROM the facts, so a summary
//                   written before the deletion can still quote them
//
// Run: npm run memory:recover:scan
import { createServiceClient } from "../src/lib/supabase";

/** The keys that lived in the destroyed "Küche" topic. */
const LOST_KEYS = [
  "Fehlende Gewürze",
  "Koch-Skill",
  "Gekochtes heute",
  "Vorräte aktuell",
  "geplantes_essen",
  "curry_rezept",
  "batch_cooking",
  "kochen_mit_vorhandenen_zutaten",
  "cooking_style",
  "kochlevel",
];

/**
 * Search terms per lost key: what the VALUE would have contained. A key alone
 * is useless to a text search — nobody writes "kochlevel" in a chat message,
 * they write what they can cook.
 */
const TERMS: Record<string, string[]> = {
  "Fehlende Gewürze": ["gewürz", "curry", "kreuzkümmel", "kurkuma", "paprika"],
  "Koch-Skill": ["koch", "kochen", "rezept"],
  "Gekochtes heute": ["gekocht", "gericht", "heute gemacht", "dal", "pfanne"],
  "Vorräte aktuell": ["vorrat", "vorräte", "verräte", "kühlschrank", "einkauf"],
  geplantes_essen: ["geplant", "nächstes gericht", "essen plan"],
  curry_rezept: ["curry"],
  batch_cooking: ["batch", "vorkochen", "meal prep"],
  kochen_mit_vorhandenen_zutaten: ["vorhanden", "zutaten", "resten"],
  cooking_style: ["kochstil", "koche", "braten", "dampf"],
  kochlevel: ["kochlevel", "erfahren", "anfänger", "kann kochen"],
};

const LIMIT_PER_TERM = 6;

function line(text = ""): void {
  console.log(text);
}

function snippet(text: string, term: string, width = 160): string {
  const i = text.toLowerCase().indexOf(term.toLowerCase());
  const start = Math.max(0, i - Math.floor(width / 3));
  const cut = text.slice(start, start + width).replace(/\s+/g, " ");
  return `${start > 0 ? "…" : ""}${cut}${start + width < text.length ? "…" : ""}`;
}

async function main(): Promise<void> {
  const db = createServiceClient();
  line("READ-ONLY recovery scan. Nothing is written.\n");

  // --- 0. the state, as a baseline -----------------------------------------
  const { data: topicRows } = await db.from("memory_topics").select("id,title,summary");
  const topics = (topicRows ?? []) as { id: string; title: string; summary: string | null }[];
  const titleOf = new Map(topics.map((t) => [t.id, t.title]));
  const { data: factRows } = await db
    .from("memory_facts")
    .select("id,topic_id,key,value,status,kind,pinned,updated_at");
  const facts = (factRows ?? []) as {
    id: string;
    topic_id: string;
    key: string;
    value: string;
    status: string;
    kind: string;
    pinned: boolean;
    updated_at: string;
  }[];
  const active = facts.filter((f) => f.status === "active");
  line(`0. baseline: ${topics.length} topic(s), ${facts.length} fact row(s) (${active.length} active)\n`);

  // --- 1. the same claim under another key? --------------------------------
  // A move that failed can still have been REDUNDANT: the value may exist in the
  // surviving topic under a different key, which is what a merge is for.
  line("1. does the surviving topic already carry the same claim?");
  const survivor = topics.find((t) => /küche/i.test(t.title));
  if (!survivor) {
    line("   no kitchen topic found — cannot compare");
  } else {
    const inSurvivor = active.filter((f) => f.topic_id === survivor.id);
    line(`   "${survivor.title}": ${inSurvivor.length} active fact(s)`);
    for (const key of LOST_KEYS) {
      const terms = TERMS[key] ?? [key];
      const hits = inSurvivor.filter((f) =>
        terms.some((t) => f.key.toLowerCase().includes(t) || f.value.toLowerCase().includes(t))
      );
      if (hits.length === 0) continue;
      line(`   ${key} — ${hits.length} candidate(s) under other keys:`);
      for (const h of hits.slice(0, LIMIT_PER_TERM)) {
        line(`      ${h.key} [${h.kind}${h.pinned ? " pinned" : ""}] = ${h.value.slice(0, 110)}`);
      }
    }
  }

  // --- 2. the same KEY anywhere, any status --------------------------------
  line("\n2. the lost keys anywhere in memory_facts (any topic, any status)");
  for (const key of LOST_KEYS) {
    const norm = key.toLowerCase().trim();
    const rows = facts.filter((f) => f.key.toLowerCase().trim() === norm);
    if (rows.length === 0) {
      line(`   ${key}: no row with this key anywhere`);
      continue;
    }
    for (const r of rows) {
      line(`   ${key}: [${r.status}] ${titleOf.get(r.topic_id) ?? "?"} = ${r.value.slice(0, 110)}`);
    }
  }

  // --- 3. superseded history in the surviving topic ------------------------
  // Superseded rows are never deleted, so an OLD value of the same key survives
  // even when the live one is gone — worth printing because it is the closest
  // thing to a backup the store has.
  line("\n3. superseded history touching the lost subjects");
  const superseded = facts.filter((f) => f.status !== "active");
  for (const key of LOST_KEYS) {
    const terms = TERMS[key] ?? [key];
    const rows = superseded.filter((f) =>
      terms.some((t) => f.key.toLowerCase().includes(t) || f.value.toLowerCase().includes(t))
    );
    if (rows.length === 0) continue;
    line(`   ${key} — ${rows.length} historical row(s):`);
    for (const r of rows.slice(0, LIMIT_PER_TERM)) {
      line(`      [${r.status}] ${titleOf.get(r.topic_id) ?? "?"} › ${r.key} = ${r.value.slice(0, 110)}`);
    }
  }

  // --- 4. coach_memory, the pre-0018 store ---------------------------------
  const { data: coachRows, error: coachErr } = await db
    .from("coach_memory")
    .select("kind,text,category,created_at");
  if (coachErr) {
    line(`\n4. coach_memory: unreadable (${coachErr.message})`);
  } else {
    const notes = (coachRows ?? []) as { kind: string; text: string; category: string | null; created_at: string }[];
    line(`\n4. coach_memory (${notes.length} row(s), read-only legacy store)`);
    let printed = 0;
    for (const n of notes) {
      const terms = Object.values(TERMS).flat();
      const hit = terms.find((t) => n.text.toLowerCase().includes(t));
      if (!hit) continue;
      printed++;
      if (printed > 30) break;
      line(`   [${n.kind}${n.category ? "/" + n.category : ""}] ${snippet(n.text, hit)}`);
    }
    if (printed === 0) line("   no note mentions any of the lost subjects");
  }

  // --- 5. the chat transcript ----------------------------------------------
  // Every turn is persisted, so this is the one store that holds his own words
  // unedited — including the corrections that were the whole point.
  const { data: chatRows, error: chatErr } = await db
    .from("chat_messages")
    .select("role,content,created_at")
    .order("created_at", { ascending: false })
    .limit(5000);
  if (chatErr) {
    line(`\n5. chat_messages: unreadable (${chatErr.message})`);
  } else {
    const msgs = (chatRows ?? []) as { role: string; content: string; created_at: string }[];
    line(`\n5. chat_messages (${msgs.length} recent row(s), newest first)`);
    for (const [key, terms] of Object.entries(TERMS)) {
      const hits = msgs.filter((m) => terms.some((t) => m.content.toLowerCase().includes(t)));
      if (hits.length === 0) continue;
      line(`   ${key} — ${hits.length} message(s), newest ${hits[0].created_at.slice(0, 16)}:`);
      for (const h of hits.slice(0, 3)) {
        const term = terms.find((t) => h.content.toLowerCase().includes(t)) ?? terms[0];
        line(`      [${h.role} ${h.created_at.slice(0, 16)}] ${snippet(h.content, term)}`);
      }
    }
  }

  // --- 6. nightly observations and summaries -------------------------------
  const { data: reviewRows } = await db
    .from("memory_reviews")
    .select("ran_at,observations,notes")
    .order("ran_at", { ascending: false })
    .limit(30);
  const reviews = (reviewRows ?? []) as { ran_at: string; observations: unknown; notes: string | null }[];
  line(`\n6. memory_reviews (${reviews.length} row(s))`);
  let reviewHits = 0;
  const allTerms = Object.values(TERMS).flat();
  for (const r of reviews) {
    const blob = JSON.stringify(r.observations ?? []) + " " + (r.notes ?? "");
    const hit = allTerms.find((t) => blob.toLowerCase().includes(t));
    if (!hit) continue;
    reviewHits++;
    if (reviewHits > 20) break;
    line(`   [${r.ran_at.slice(0, 16)}] ${snippet(blob, hit)}`);
  }
  if (reviewHits === 0) line("   no observation mentions any of the lost subjects");

  line("\n7. topic summaries that mention them (generated FROM the facts)");
  let summaryHits = 0;
  for (const t of topics) {
    if (!t.summary) continue;
    const hit = allTerms.find((x) => t.summary!.toLowerCase().includes(x));
    if (!hit) continue;
    summaryHits++;
    if (summaryHits > 12) break;
    line(`   ${t.title}: ${snippet(t.summary, hit, 200)}`);
  }
  if (summaryHits === 0) line("   no summary mentions any of them");

  line("\nNothing was written. Decide from here what is worth re-adding by hand.");
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
