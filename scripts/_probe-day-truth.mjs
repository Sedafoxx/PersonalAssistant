#!/usr/bin/env node
// Throwaway: the four symptoms he named, checked against the store rather than argued about.
//   1. todos created "in 2 ways" (a plan block AND a streak todo for one intention)
//   2. old day-todos that were never cleaned by themselves
//   3. a todo he had already ticked, proposed again in the evening
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

for (const line of readFileSync(new URL("../.env.local", import.meta.url), "utf8").split("\n")) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
  if (m) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}

const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

const today = "2026-10-12";

// --- 1. today's rows: two ways for one intention? --------------------------
const { data: todayRows } = await db
  .from("items")
  .select("id,title,status,planned_for,planned_time,goal_id,tags,resolved_at,created_at")
  .eq("type", "todo")
  .eq("planned_for", today)
  .order("created_at", { ascending: true });

console.log(`=== today's day rows (${(todayRows ?? []).length}) ===`);
for (const r of todayRows ?? []) {
  console.log(
    `  ${r.status.padEnd(8)} ${String(r.planned_time ?? "--:--").slice(0, 5)}  ${r.title}` +
      `   goal=${r.goal_id ? "yes" : "-"} tags=[${(r.tags ?? []).join(",")}] created=${r.created_at?.slice(11, 16)}` +
      (r.resolved_at ? ` resolved=${r.resolved_at.slice(11, 16)}` : "")
  );
}

// --- 2. old day-todos still active ----------------------------------------
const { data: stale } = await db
  .from("items")
  .select("title,planned_for,status,tags")
  .eq("type", "todo")
  .eq("status", "active")
  .lt("planned_for", today)
  .order("planned_for", { ascending: true });

console.log(`\n=== day-todos from BEFORE today that are still active (${(stale ?? []).length}) ===`);
for (const r of stale ?? []) {
  console.log(`  ${r.planned_for}  ${r.title}   tags=[${(r.tags ?? []).join(",")}]`);
}

// --- 3. the ones he ticked today ------------------------------------------
const { data: resolved } = await db
  .from("items")
  .select("title,status,resolved_at")
  .eq("type", "todo")
  .eq("planned_for", today)
  .not("resolved_at", "is", null);
console.log(`\n=== ticked today (${(resolved ?? []).length}) ===`);
for (const r of resolved ?? []) console.log(`  ${r.resolved_at?.slice(11, 16)}  [${r.status}] ${r.title}`);
