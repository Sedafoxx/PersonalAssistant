#!/usr/bin/env node
// Throwaway: WHICH pantry row was current, and what does "current" look like in this table?
// All 17 vorratsschrank rows read superseded, so the register renders empty — this finds the last live
// one (and the vocabulary to restore it with) before anything is written back.
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

for (const line of readFileSync(new URL("../.env.local", import.meta.url), "utf8").split("\n")) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
  if (m) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}

const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

const { data: rows } = await db
  .from("memory_facts")
  .select("id,key,status,kind,source_ref,value,created_at,updated_at,superseded_by")
  .ilike("key", "vorratsschrank")
  .order("updated_at", { ascending: false })
  .limit(4);

for (const r of rows ?? []) {
  console.log(
    `${r.updated_at?.slice(0, 19)}  status=${r.status}  kind=${r.kind}  superseded_by=${r.superseded_by ?? "-"}\n  ref: ${r.source_ref ?? "-"}\n  value: ${String(r.value ?? "").replace(/\n/g, " | ").slice(0, 200)}\n`
  );
}

const { data: byStatus } = await db.from("memory_facts").select("status,kind").limit(1000);
const statuses = new Map();
const kinds = new Map();
for (const r of byStatus ?? []) {
  statuses.set(r.status, (statuses.get(r.status) ?? 0) + 1);
  kinds.set(r.kind, (kinds.get(r.kind) ?? 0) + 1);
}
console.log("statuses in use:", JSON.stringify([...statuses]));
console.log("kinds in use:", JSON.stringify([...kinds]));
