#!/usr/bin/env node
// Throwaway but reusable: "look in the X" searches. Give it a term and it finds it in
// every place he writes things down — his notes, his journal, what he TOLD the assistant
// in chat, the memory facts, the suggestions. Written because guessing which store holds a
// half-remembered note is slower than asking all of them.
//
// Run: node --env-file=.env.local scripts/_probe-search.mjs streak
import { createClient } from "@supabase/supabase-js";

const term = (process.argv[2] ?? "").trim();
if (!term) {
  console.error("usage: node --env-file=.env.local scripts/_probe-search.mjs <term>");
  process.exit(1);
}

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
const db = createClient(url, key, { auth: { persistSession: false } });

/** table, the columns worth printing, and which of them to search. */
const TARGETS = [
  { table: "items", show: ["type", "title", "status"], search: ["title", "content"], order: "updated_at" },
  { table: "chat_messages", show: ["role", "content"], search: ["content"], order: "created_at" },
  { table: "journal_entries", show: ["raw_text", "summary"], search: ["raw_text", "summary"], order: "created_at" },
  { table: "memory_facts", show: ["key", "value", "status"], search: ["key", "value"], order: "updated_at" },
  { table: "suggestions", show: ["title", "rationale", "evidence", "status"], search: ["title", "rationale", "evidence"], order: "created_at" },
  { table: "daily_reflections", show: ["day", "notes"], search: ["notes"], order: "created_at" },
  { table: "open_loops", show: ["subject", "state", "next_step"], search: ["subject", "next_step"], order: "updated_at" },
  { table: "coach_memory", show: ["kind", "text"], search: ["text"], order: "created_at" },
  { table: "list_items", show: ["list", "name"], search: ["name"], order: "created_at" },
];

const one = (s) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, 220);

for (const t of TARGETS) {
  const or = t.search.map((c) => `${c}.ilike.%${term}%`).join(",");
  const { data, error } = await db
    .from(t.table)
    .select(["id", ...new Set([...t.show, ...t.search, t.order])].join(","))
    .or(or)
    .order(t.order, { ascending: false })
    .limit(12);
  if (error) {
    console.log(`=== ${t.table}: ${error.message}`);
    continue;
  }
  const rows = data ?? [];
  console.log(`=== ${t.table}: ${rows.length} match(es)`);
  for (const row of rows) {
    const r = row;
    const stamp = String(r[t.order] ?? "").slice(0, 16);
    const when = r.day ? String(r.day) : stamp;
    const bits = t.show
      .map((c) => {
        const v = one(r[c]);
        return v ? `${c}="${v}"` : "";
      })
      .filter(Boolean)
      .join(" ");
    console.log(`  [${when}] ${bits}`);
  }
}
