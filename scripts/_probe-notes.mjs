#!/usr/bin/env node
// Throwaway: dump the newest rows of every table that holds things he wrote by hand, so a
// half-remembered note ("there is another bug in the todos") can be FOUND instead of
// guessed at. Prints columns first, from PostgREST's own schema, because guessing column
// names is how the first attempt died.
import { createClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
const db = createClient(url, key, { auth: { persistSession: false } });

const CANDIDATES = [
  "ideas",
  "suggestions",
  "journal_entries",
  "daily_reflections",
  "open_loops",
  "coach_memory",
  "memory_facts",
  "items",
  "list_items",
];

const spec = await fetch(`${url}/rest/v1/`, {
  headers: { apikey: key, Authorization: `Bearer ${key}` },
}).then((r) => r.json());
const defs = spec.definitions ?? spec.components?.schemas ?? {};

for (const table of CANDIDATES) {
  const def = defs[table];
  if (!def) {
    console.log(`=== ${table}: not exposed ===`);
    continue;
  }
  const cols = Object.keys(def.properties ?? {});
  const timeCol = cols.includes("created_at") ? "created_at" : cols.includes("updated_at") ? "updated_at" : null;
  let q = db.from(table).select("*").limit(6);
  if (timeCol) q = q.order(timeCol, { ascending: false });
  const { data, error } = await q;
  console.log(`=== ${table} (${cols.length} cols${timeCol ? `, newest 6 by ${timeCol}` : ""}) ===`);
  if (error) {
    console.log(`  ! ${error.message}`);
    continue;
  }
  for (const row of data ?? []) {
    const r = { ...row };
    // Embeddings would drown the output; the point here is the words.
    delete r.embedding;
    const text = JSON.stringify(r).replace(/\\n/g, " ");
    console.log(`  ${text.slice(0, 300)}`);
  }
}
