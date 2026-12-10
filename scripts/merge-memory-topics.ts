// MERGE THE NEAR-DUPLICATE MEMORY TOPICS — dry run by default (2026-12-05).
//
// The read side is fixed (memory-topics.ts: every new topic is mapped onto the closed vocabulary). This is the CLEAN-UP
// of what the old behaviour left behind: 73 topics, Arbeit split over six, relationships over five, day planning over
// six. Facts are MOVED, never deleted — the target topic takes them, and the emptied topic row goes away.
//
// Run:  npm run memory:topics                 (dry run: what would move where)
//       npm run memory:topics -- --apply      (do it)
//
// It reads `canonicalTopic`, the same function the app now uses on every write, so the merge and the future writes
// cannot disagree about where a subject belongs.

import { createServiceClient } from "../src/lib/supabase";
import { canonicalTopic } from "../src/lib/memory-topics";
import { slugifyTopic } from "../src/lib/memory";

const apply = process.argv.includes("--apply");
const db = createServiceClient();

interface Topic {
  id: string;
  slug: string;
  title: string;
}

async function main(): Promise<void> {
  const [{ data: topicData, error: tErr }, { data: factRows, error: fErr }] = await Promise.all([
    db.from("memory_topics").select("id,slug,title"),
    db.from("memory_facts").select("topic_id"),
  ]);
  if (tErr) throw new Error(tErr.message);
  if (fErr) throw new Error(fErr.message);

  const topics = (topicData ?? []) as Topic[];
  const counts = new Map<string, number>();
  for (const f of (factRows ?? []) as { topic_id: string | null }[]) {
    if (!f.topic_id) continue;
    counts.set(f.topic_id, (counts.get(f.topic_id) ?? 0) + 1);
  }

  // Group by where the vocabulary says the topic belongs.
  const groups = new Map<string, Topic[]>();
  for (const t of topics) {
    const canonical = canonicalTopic(t.title).title;
    const list = groups.get(canonical) ?? [];
    list.push(t);
    groups.set(canonical, list);
  }

  const merges = [...groups.entries()].filter(([, list]) => list.length > 1);
  const renames = [...groups.entries()].filter(([canonical, list]) => list.length === 1 && list[0].title !== canonical);
  const untouched = [...groups.entries()].filter(([canonical, list]) => list.length === 1 && list[0].title === canonical);

  console.log(
    `\n${topics.length} topic(s) → ${groups.size} subject(s): ${merges.length} merge(s), ${renames.length} rename(s), ` +
      `${untouched.length} already canonical\n`
  );

  let movedFacts = 0;
  let deletedTopics = 0;

  for (const [canonical, list] of merges) {
    // THE KEEPER IS THE ONE ALREADY NAMED CORRECTLY, not the biggest one (2026-12-05). The first version kept the
    // topic with the most facts and then renamed it — so "Arbeit & KI" (49 facts) would have become "Arbeit" and the
    // row he is used to seeing simply renamed. Keeping the canonical row means the merge adds to something that was
    // already right; only when no row carries the canonical name does the biggest one win and get renamed.
    const exact = list.find((t) => t.title === canonical);
    const sorted = [...list].sort((a, b) => (counts.get(b.id) ?? 0) - (counts.get(a.id) ?? 0));
    const target = exact ?? sorted[0];
    const others = list.filter((t) => t.id !== target.id);
    console.log(`  ${canonical}`);
    console.log(`    keep  "${target.title}" (${counts.get(target.id) ?? 0} fact(s))`);
    if (target.title !== canonical) console.log(`    …and RENAME it to "${canonical}"`);
    for (const other of others) {
      const n = counts.get(other.id) ?? 0;
      movedFacts += n;
      deletedTopics++;
      console.log(`    merge "${other.title}" (${n} fact(s)) into it`);
      if (apply) {
        if (n > 0) {
          const { error } = await db.from("memory_facts").update({ topic_id: target.id }).eq("topic_id", other.id);
          if (error) throw new Error(`moving facts from "${other.title}": ${error.message}`);
        }
        const { error: delErr } = await db.from("memory_topics").delete().eq("id", other.id);
        if (delErr) throw new Error(`removing "${other.title}": ${delErr.message}`);
      }
    }
    if (apply && target.title !== canonical) {
      const { error } = await db
        .from("memory_topics")
        .update({ title: canonical, slug: slugifyTopic(canonical) || "general" })
        .eq("id", target.id);
      if (error) throw new Error(`renaming "${target.title}": ${error.message}`);
    }
  }

  for (const [canonical, list] of renames) {
    console.log(`  rename "${list[0].title}" → "${canonical}" (${counts.get(list[0].id) ?? 0} fact(s))`);
    if (apply) {
      const { error } = await db
        .from("memory_topics")
        .update({ title: canonical, slug: slugifyTopic(canonical) || "general" })
        .eq("id", list[0].id);
      if (error) throw new Error(`renaming "${list[0].title}": ${error.message}`);
    }
  }

  console.log(
    `\n${apply ? "applied" : "dry run"}: ${deletedTopics} topic row(s) folded, ${movedFacts} fact(s) moved, ` +
      `${renames.length} renamed` +
      (apply ? "" : "\nrerun with --apply to do it")
  );

  if (apply) {
    const { count } = await db.from("memory_topics").select("id", { count: "exact", head: true });
    console.log(`\nnow ${count ?? "?"} topic(s) — one per subject the vocabulary knows.`);
  }
}

main().catch((err) => {
  console.error("merge failed:", err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
