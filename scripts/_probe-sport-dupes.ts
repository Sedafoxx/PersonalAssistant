// Throwaway: after today's gym session, is "one truth, one slot" actually true in the Sport topic?
//
// Two spellings appeared in the log (`adduktor` at 11:31, `adductor` at 11:42), and `beinpresse` was retired and
// re-added 4 seconds later. This prints the LIVE rows only, so the answer is about what she will read, not history.

import { createServiceClient } from "../src/lib/supabase";

interface Row {
  key: string;
  value: string;
  kind: string;
  status: string;
  pinned: boolean;
  updated_at: string;
}

async function main(): Promise<void> {
  const db = createServiceClient();
  const { data: topics } = await db.from("memory_topics").select("id,title");
  const sport = ((topics ?? []) as { id: string; title: string }[]).filter((t) => /sport/i.test(t.title));

  for (const t of sport) {
    const { data } = await db
      .from("memory_facts")
      .select("key,value,kind,status,pinned,updated_at")
      .eq("topic_id", t.id)
      .eq("status", "active")
      .order("updated_at", { ascending: false });
    const rows = (data ?? []) as Row[];
    console.log(`\n=== ${t.title}: ${rows.length} ACTIVE facts ===`);
    for (const r of rows) {
      console.log(
        `${r.updated_at.slice(0, 16)}  ${r.pinned ? "PIN " : "    "}${r.kind.padEnd(8)} ${r.key.padEnd(22)} = ${r.value}`
      );
    }
    const keys = rows.map((r) => r.key.toLowerCase().replace(/[^a-z]/g, ""));
    const seen = new Map<string, string[]>();
    for (const r of rows) {
      const k = r.key.toLowerCase().replace(/[^a-z]/g, "");
      seen.set(k, [...(seen.get(k) ?? []), r.value]);
    }
    const dups = [...seen.entries()].filter(([, v]) => v.length > 1);
    console.log(`exact-key duplicates: ${dups.length ? JSON.stringify(dups) : "none"}`);
    // The interesting case: near-duplicate keys that mean the same machine.
    const near = keys.filter((k, i) => k.length > 4 && keys.some((o, j) => j !== i && o !== k && (o.startsWith(k) || k.startsWith(o))));
    console.log(`near-duplicate keys: ${near.length ? [...new Set(near)].join(", ") : "none"}`);
  }

  const { data: notes } = await db
    .from("items")
    .select("title,content,created_at,type")
    .ilike("title", "%Leg Day%")
    .order("created_at", { ascending: false })
    .limit(5);
  console.log(`\n=== "Leg Day" items (${(notes ?? []).length}) ===`);
  for (const n of (notes ?? []) as { title: string; content: string | null; created_at: string; type: string }[]) {
    console.log(`\n${n.created_at.slice(0, 16)}  [${n.type}] ${n.title}\n${(n.content ?? "").slice(0, 400)}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
