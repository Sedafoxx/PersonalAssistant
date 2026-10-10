#!/usr/bin/env node
// Throwaway: EVERY note, by title. The affirmation note is referenced ("Verwandt: Affirmationen im
// Today-Tab (eigene Notiz)") but matches no obvious keyword, so the list itself is the fastest way to
// recognise it — his titles are descriptive.
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

for (const line of readFileSync(new URL("../.env.local", import.meta.url), "utf8").split("\n")) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
  if (m) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}

const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

const { data } = await db
  .from("items")
  .select("title,content,status,updated_at")
  .eq("type", "note")
  .order("updated_at", { ascending: false });

console.log(`${(data ?? []).length} note(s):\n`);
for (const n of data ?? []) {
  const head = String(n.content ?? "").replace(/\s+/g, " ").slice(0, 90);
  console.log(`${n.updated_at?.slice(0, 10)} [${n.status}] ${n.title}\n    ${head}`);
}
