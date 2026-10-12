#!/usr/bin/env node
// Throwaway: every register, with its items — because the last red case (kitchen-in) may be a
// MIS-SPECIFIED CASE rather than a miss: she called update_register four times and the pantry still
// lacks Mangold, which is what a leafy green filed in the FRIDGE looks like.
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
  .from("memory_facts")
  .select("key,value,status,kind,updated_at")
  .eq("status", "active")
  .order("updated_at", { ascending: false })
  .limit(500);

if (error) {
  console.log("ERROR:", error.message);
} else {
  const regs = (data ?? []).filter((r) => r.kind === "register");
  console.log(`${regs.length} active register row(s)\n`);
  for (const r of regs) {
    const items = String(r.value ?? "").split("\n").map((l) => l.replace(/^-\s*/, "").trim()).filter(Boolean);
    const hasMangold = items.some((i) => /mangold/i.test(i));
    console.log(`--- "${r.key}"  (${items.length} items)${hasMangold ? "   <<< MANGOLD IS HERE" : ""}`);
    console.log(`    ${items.join(", ").slice(0, 400)}`);
  }
  const anywhere = regs.some((r) => /mangold/i.test(String(r.value ?? "")));
  console.log(`\nMangold present in ANY register: ${anywhere}`);
}
