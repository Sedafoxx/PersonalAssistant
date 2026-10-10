#!/usr/bin/env node
// Throwaway: WHAT DID THE MODEL ACTUALLY SEND? The eval's `calls` carry only {name, ok}, but every
// call is logged with its arguments — so the two add_day_task calls of one-row-per-truth can be read
// instead of guessed at.
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

for (const line of readFileSync(new URL("../.env.local", import.meta.url), "utf8").split("\n")) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
  if (m) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}

const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

// Filter in the QUERY: the restructure case alone can log 25 calls, which pushes the row of interest
// out of a fixed-size window (found the hard way).
const wanted = process.argv[2] ?? "add_day_task";
const { data, error } = await db
  .from("tool_events")
  .select("*")
  .ilike("name", `%${wanted}%`)
  .order("created_at", { ascending: false })
  .limit(12);

if (error) {
  console.log("error:", error.message);
} else {
  for (const row of data ?? []) {
    const text = JSON.stringify(row);
    if (!/add_day_task|one-row/.test(text) && !/"n"/.test(text)) continue;
    console.log(text.slice(0, 500));
  }
}
