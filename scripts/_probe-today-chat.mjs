#!/usr/bin/env node
// Throwaway: today's conversation, with the tool calls that sat behind each turn.
//
// "Today" is the APP day (04:00 local boundary, the same rule every other view uses), so a late-night
// message belongs to the day that just ended rather than silently starting a new one.
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

for (const line of readFileSync(new URL("../.env.local", import.meta.url), "utf8").split("\n")) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
  if (m) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}

const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

// 04:00 local (Europe/Vienna, UTC+2 in October) = 02:00Z.
const day = process.argv[2] ?? new Date().toISOString().slice(0, 10);
const since = new Date(`${day}T02:00:00.000Z`).toISOString();
console.log(`=== messages since ${since} (app-day ${day}) ===\n`);

// `chat_messages`, not `messages`: the first attempt found an empty table and reported "0 message(s)"
// without an error, which would have let me "review" a conversation I had never read.
const { data: msgs, error } = await db
  .from("chat_messages")
  .select("*")
  .gte("created_at", since)
  .order("created_at", { ascending: true })
  .limit(400);

if (error) {
  console.log("messages error:", error.message);
} else {
  console.log(`columns: ${Object.keys(msgs?.[0] ?? {}).join(", ")}\n`);
  for (const m of msgs ?? []) {
    const who = m.role === "assistant" ? "NOVA" : "HE";
    const text = String(m.content ?? "").replace(/\s+/g, " ");
    console.log(`--- ${m.created_at?.slice(11, 19)} [${who}] (${text.length} chars)`);
    console.log(`    ${text.slice(0, 700)}${text.length > 700 ? " …" : ""}`);
  }
  console.log(`\n${(msgs ?? []).length} message(s)`);
}

const { data: calls } = await db
  .from("tool_events")
  .select("name,args,ok,error,created_at")
  .gte("created_at", since)
  .order("created_at", { ascending: true })
  .limit(400);

console.log(`\n=== ${(calls ?? []).length} tool call(s) today ===`);
for (const c of calls ?? []) {
  console.log(
    `${c.created_at?.slice(11, 19)} ${c.name}${c.ok ? "" : " !FAILED"} ${JSON.stringify(c.args ?? {}).slice(0, 160)}` +
      (c.ok ? "" : `  → ${String(c.error ?? "").slice(0, 120)}`)
  );
}
