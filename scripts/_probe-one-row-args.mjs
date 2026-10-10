#!/usr/bin/env node
// Throwaway: WHAT DID THE MODEL ACTUALLY SEND? The eval's `calls` carry only {name, ok}, but every
// call is logged with its arguments — so the calls of one-row-per-truth can be read, not guessed at.
//
// Run: node scripts/_probe-one-row-args.mjs            # the newest calls, whatever they are
//      node scripts/_probe-one-row-args.mjs update_item # only calls whose name matches
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

for (const line of readFileSync(new URL("../.env.local", import.meta.url), "utf8").split("\n")) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
  if (m) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}

const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

const wanted = process.argv[2] ?? null;

let query = db.from("tool_events").select("*").order("created_at", { ascending: false }).limit(15);
const { data, error } = await query;

if (error) {
  console.log("ERROR:", error.message);
} else {
  console.log(`${(data ?? []).length} row(s); wanted=${wanted ?? "(any)"}\n`);
  for (const row of data ?? []) {
    const name = String(row.name ?? row.tool ?? "?");
    if (wanted && !name.includes(wanted)) continue;
    console.log(`${row.created_at?.slice(11, 19)}  ${name}  ${JSON.stringify(row.args ?? {}).slice(0, 220)}`);
  }
}
