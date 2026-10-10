#!/usr/bin/env node
// Throwaway: the FULL text of his calendar/event-idea, so the tab is built from what he wrote
// rather than from a paraphrase of it.
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

for (const line of readFileSync(new URL("../.env.local", import.meta.url), "utf8").split("\n")) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
  if (m) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}

const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

const { data: notes } = await db
  .from("items")
  .select("id,type,title,content,status,created_at,updated_at")
  .in("type", ["note"])
  .order("updated_at", { ascending: false })
  .limit(300);

const needles = ["event", "kalender", "option", "poster", "termin"];
const hits = (notes ?? []).filter((r) =>
  needles.some((n) => `${r.title ?? ""} ${r.content ?? ""}`.toLowerCase().includes(n))
);

console.log(`=== NOTES mentioning event/kalender/option/poster (${hits.length}) ===\n`);
for (const r of hits) {
  console.log(`--- ${r.updated_at?.slice(0, 10)}  [${r.status}]  ${r.title}`);
  console.log(r.content ?? "(no content)");
  console.log();
}

const { data: facts } = await db
  .from("memory_facts")
  .select("key,value,updated_at")
  .or("key.ilike.%event%,key.ilike.%app-idee%,key.ilike.%kalender%,value.ilike.%Event-Tab%")
  .limit(40);

console.log(`=== MEMORY FACTS about the idea (${(facts ?? []).length}) ===\n`);
for (const f of facts ?? []) {
  console.log(`--- ${f.updated_at?.slice(0, 10)}  ${f.key}\n${f.value}\n`);
}
