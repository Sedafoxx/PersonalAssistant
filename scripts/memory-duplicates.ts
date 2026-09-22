// Find the memory slots that are the same concept under two names — the last open item from the
// language cleanup, and the thing a consolidation pass would merge.
//
// WHY THIS IS A REPORT AND NOT A FIX: a merge is irreversible in the sense that matters (two
// values, one survivor) and the cost of guessing wrong is exactly the data loss that happened on
// 2026-09-20. So this finds and ranks candidates; a human approves them; the merge then goes
// through the same discipline as every other destructive pass in this repo.
//
// HOW IT FINDS THEM, with no model call: every active fact already stores its embedding, so
// candidate pairs are just the pairs whose meanings are close — cosine similarity — and the
// interesting ones are those whose KEY NAMES differ (same key in two topics is the simpler,
// older duplication case). Two signals, in order of strength:
//   - the meanings are close (cosine ≥ threshold, default 0.82)
//   - the key names look related (shared tokens after folding umlauts, e.g. koch/kochstil)
// Both are printed, because the second catches a pair whose values are worded very differently.
//
// Run: npm run memory:duplicates                 (within-topic pairs, the usual case)
//      npm run memory:duplicates -- --cross      (also across topics — noisier)
//      npm run memory:duplicates -- --threshold=0.75 --limit=40
//      npm run memory:duplicates -- --norm       (what a STRICTER key_norm would collide)
//
// WHY --norm EXISTS: the cosine scan measures MEANING, so it reports pairs like
// "frozen_mixed_vegetables" = "in stock" / "frozen mixed vegetables" = "in stock". Those are not
// a judgment call — they are one slot with the separator spelled differently, and the unique
// partial index memory_facts_active_key (topic_id, key_norm) should have made the second one
// impossible. It did not, because key_norm is only lower(btrim(key)): it folds case and
// surrounding whitespace, and nothing else. So --norm applies the norm the index WOULD need
// (umlauts expanded, every run of non-alphanumerics collapsed to one underscore) and prints the
// live facts that collapse onto each other. That is the exact set that has to be merged before
// the index could be rebuilt, and it is the answer to "is tightening key_norm worth a migration,
// or is it three rows?".
import { createServiceClient } from "../src/lib/supabase";

const args = process.argv.slice(2);
const flagValue = (name: string, fallback: number): number => {
  const hit = args.find((a) => a.startsWith(`--${name}=`));
  return hit ? Number(hit.split("=")[1]) : fallback;
};
const CROSS = args.includes("--cross");
const NORM_ONLY = args.includes("--norm");
const THRESHOLD = flagValue("threshold", 0.82);
const LIMIT = flagValue("limit", 30);

interface Fact {
  id: string;
  topic_id: string;
  key: string;
  value: string;
  kind: string;
  pinned: boolean;
  embedding: number[] | string | null;
}

function vectorOf(raw: number[] | string | null): number[] | null {
  if (!raw) return null;
  if (Array.isArray(raw)) return raw;
  // pgvector comes back as the literal "[0.1,0.2,…]" through PostgREST.
  const text = String(raw).replace(/^\[|\]$/g, "");
  const parts = text.split(",");
  const out = new Array(parts.length);
  for (let i = 0; i < parts.length; i++) {
    const n = Number(parts[i]);
    if (Number.isNaN(n)) return null;
    out[i] = n;
  }
  return out;
}

function cosine(a: number[], b: number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

/** Key tokens after folding umlauts, so "nächstes_gericht" and "naechstes_gericht" agree. */
function keyTokens(key: string): Set<string> {
  const folded = key
    .toLowerCase()
    .replace(/ä/g, "a")
    .replace(/ö/g, "o")
    .replace(/ü/g, "u")
    .replace(/ß/g, "s")
    .replace(/ae/g, "a")
    .replace(/oe/g, "o")
    .replace(/ue/g, "u");
  return new Set(
    folded.split(/[^a-z0-9]+/).filter((t) => t.length >= 3 && t !== "der" && t !== "die")
  );
}

function keysLookAlike(a: string, b: string): boolean {
  const ta = keyTokens(a);
  const tb = keyTokens(b);
  for (const t of ta) {
    for (const u of tb) if (t === u || t.includes(u) || u.includes(t)) return true;
  }
  return false;
}

const one = (s: string, n = 70) => s.replace(/\s+/g, " ").slice(0, n);

/**
 * The norm `key_norm` WOULD need to catch separator variants: umlauts expanded to their ASCII
 * spelling (so "nächstes_gericht" and "naechstes_gericht" agree) and every run of anything that
 * is not a letter or a digit collapsed to a single underscore.
 */
function strictNorm(key: string): string {
  return key
    .toLowerCase()
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

/**
 * --norm: read-only. Groups the live facts by strictNorm and prints the groups that already
 * collide. The unique index is per (topic_id, key_norm), so that is the scope here; a duplicate
 * ACROSS topics is a different, semantic problem and belongs to the cosine scan.
 */
async function normReport(db: ReturnType<typeof createServiceClient>): Promise<void> {
  const { data: topicRows } = await db.from("memory_topics").select("id,title");
  const titleOf = new Map(
    ((topicRows ?? []) as { id: string; title: string }[]).map((t) => [t.id, t.title])
  );

  const { data, error } = await db
    .from("memory_facts")
    .select("id,topic_id,key,value,kind,pinned")
    .eq("status", "active");
  if (error) throw new Error(error.message);
  const facts = (data ?? []) as Omit<Fact, "embedding">[];

  console.log(`key_norm today is lower(btrim(key)) — ${facts.length} active fact(s).`);
  console.log("Groups that would collide under the stricter norm (umlauts expanded, separators folded):\n");

  const groups = new Map<string, Omit<Fact, "embedding">[]>();
  for (const f of facts) {
    const bucket = `${f.topic_id}|${strictNorm(f.key)}`;
    const list = groups.get(bucket);
    if (list) list.push(f);
    else groups.set(bucket, [f]);
  }

  const collisions = [...groups.values()].filter((g) => g.length > 1);
  let sameValue = 0;
  let needsHuman = 0;
  for (const g of collisions) {
    const distinct = new Set(g.map((f) => f.value.trim().toLowerCase()));
    const identical = distinct.size === 1;
    if (identical) sameValue++;
    else needsHuman++;
    console.log(`  ${titleOf.get(g[0].topic_id)}`);
    console.log(`    one slot: ${strictNorm(g[0].key)}`);
    for (const f of g) {
      console.log(
        `      ${f.key} [${f.kind}${f.pinned ? ", pinned" : ""}] = ${one(f.value)}` +
          (f.pinned ? "   <- pinned, never the loser" : "")
      );
    }
    console.log(
      `    ${identical ? "same value — mechanically mergeable" : "DIFFERENT values — a human picks the survivor"}\n`
    );
  }

  const involved = collisions.reduce((n, g) => n + g.length, 0);
  console.log(
    `${collisions.length} colliding group(s) over ${involved} fact(s): ${sameValue} with the same value, ` +
      `${needsHuman} needing a human decision.`
  );
  console.log("No writes. Merge these first; only then could the unique index move to the stricter norm.");
}

async function main(): Promise<void> {
  const db = createServiceClient();
  if (NORM_ONLY) {
    await normReport(db);
    return;
  }
  console.log(
    `duplicate-slot scan — threshold ${THRESHOLD}, ${CROSS ? "within AND across topics" : "within topics"}\n`
  );

  const { data: topicRows } = await db.from("memory_topics").select("id,title");
  const topics = (topicRows ?? []) as { id: string; title: string }[];
  const titleOf = new Map(topics.map((t) => [t.id, t.title]));

  const { data, error } = await db
    .from("memory_facts")
    .select("id,topic_id,key,value,kind,pinned,embedding")
    .eq("status", "active")
    .not("embedding", "is", null);
  if (error) throw new Error(error.message);
  const facts = (data ?? []) as Fact[];

  const withVectors = facts
    .map((f) => ({ fact: f, vec: vectorOf(f.embedding) }))
    .filter((x): x is { fact: Fact; vec: number[] } => x.vec !== null);

  console.log(
    `${facts.length} active fact(s) with an embedding (of ${
      (await db.from("memory_facts").select("id", { count: "exact", head: true }).eq("status", "active")).count
    } active)\n`
  );

  interface Hit {
    sim: number;
    sameTopic: boolean;
    keyAlike: boolean;
    a: Fact;
    b: Fact;
  }
  const hits: Hit[] = [];

  for (let i = 0; i < withVectors.length; i++) {
    for (let j = i + 1; j < withVectors.length; j++) {
      const A = withVectors[i];
      const B = withVectors[j];
      const sameTopic = A.fact.topic_id === B.fact.topic_id;
      if (!sameTopic && !CROSS) continue;
      if (A.fact.key.toLowerCase() === B.fact.key.toLowerCase() && sameTopic) continue; // that cannot happen (unique index)
      const alike = keysLookAlike(A.fact.key, B.fact.key);
      const sim = cosine(A.vec, B.vec);
      const interesting = sim >= THRESHOLD || (alike && sim >= 0.6);
      if (!interesting) continue;
      // A pair with the SAME key in two topics is the simplest duplicate of all.
      if (!sameTopic && !alike && sim < THRESHOLD) continue;
      hits.push({ sim, sameTopic, keyAlike: alike, a: A.fact, b: B.fact });
    }
  }

  hits.sort((x, y) => y.sim - x.sim);
  console.log(`${hits.length} candidate pair(s); showing the top ${Math.min(LIMIT, hits.length)}:\n`);

  for (const hit of hits.slice(0, LIMIT)) {
    const where = hit.sameTopic
      ? titleOf.get(hit.a.topic_id)
      : `${titleOf.get(hit.a.topic_id)}  ↔  ${titleOf.get(hit.b.topic_id)}`;
    const why = `${hit.sim.toFixed(2)}${hit.keyAlike ? " + keys look alike" : ""}${
      hit.sameTopic ? "" : " (cross-topic)"
    }`;
    console.log(`  ${why}`);
    console.log(`    ${where}`);
    console.log(`      ${hit.a.key} [${hit.a.kind}${hit.a.pinned ? ", pinned" : ""}] = ${one(hit.a.value)}`);
    console.log(`      ${hit.b.key} [${hit.b.kind}${hit.b.pinned ? ", pinned" : ""}] = ${one(hit.b.value)}`);
  }

  console.log(
    "\nNo writes. To merge one: keep the value that is more current, supersede the other (never\n" +
      "delete), and mark the loser's key as retired. A pinned fact is never the one that loses."
  );
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
