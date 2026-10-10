#!/usr/bin/env node
// Throwaway: is the red case failing because the eval left its OWN rows behind? If several
// "Eval-Zahnarzt …" rows sit on today, search_items returns a crowd and the correction can land on the
// wrong one — which looks exactly like "the correction was not applied".
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

for (const line of readFileSync(new URL("../.env.local", import.meta.url), "utf8").split("\n")) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
  if (m) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}

const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

const { data, error } = await db
  .from("items")
  .select("id,title,status,planned_for,planned_time,created_at")
  .ilike("title", "%Eval-%")
  .order("created_at", { ascending: false })
  .limit(40);

if (error) console.log("ERROR:", error.message);
else {
  console.log(`${(data ?? []).length} leftover eval row(s):`);
  for (const r of data ?? []) {
    console.log(`  ${r.created_at?.slice(0, 19)}  ${r.planned_for ?? "(no day)"} ${r.planned_time ?? "--:--"}  [${r.status}]  ${r.title}`);
  }
}
