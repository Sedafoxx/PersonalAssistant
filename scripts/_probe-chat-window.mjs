#!/usr/bin/env node
// Throwaway: what was actually SAID in the last few days, so an improvement review reads the
// conversation instead of inferring it from counts.
//
// Writes the FULL window to plans/_chat-window.txt (plans/ is gitignored) and prints a compact
// summary: per day, how many turns, and every USER message in full — the user's own words are the
// signal about what the app made hard.
//
// Run: node --env-file=.env.local scripts/_probe-chat-window.mjs [--days=3] [--print]
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

for (const line of readFileSync(new URL("../.env.local", import.meta.url), "utf8").split("\n")) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
  if (m) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}

const args = process.argv.slice(2);
const days = Number(args.find((a) => a.startsWith("--days="))?.slice(7) ?? 3);
const print = args.includes("--print");

const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

const since = new Date(Date.now() - days * 86400000).toISOString();
const { data, error } = await db
  .from("chat_messages")
  .select("conversation_id,role,content,created_at")
  .gte("created_at", since)
  .order("created_at", { ascending: true });
if (error) {
  console.error(error.message);
  process.exit(1);
}

const rows = data ?? [];
// Vienna local time, the zone the whole app uses.
const local = (iso) => new Date(iso).toLocaleString("sv-SE", { timeZone: "Europe/Vienna" });

const byDay = new Map();
for (const r of rows) {
  const day = local(r.created_at).slice(0, 10);
  const list = byDay.get(day) ?? [];
  list.push(r);
  byDay.set(day, list);
}

const dump = [];
for (const [day, list] of [...byDay.entries()].sort()) {
  dump.push(`\n${"=".repeat(70)}\n=== ${day}  (${list.length} turns)\n${"=".repeat(70)}`);
  for (const r of list) {
    dump.push(
      `\n[${local(r.created_at).slice(11)}] ${r.role.toUpperCase()} (conv ${(r.conversation_id ?? "-").slice(0, 8)})\n${r.content}`
    );
  }
}
mkdirSync("plans", { recursive: true });
writeFileSync("plans/_chat-window.txt", dump.join("\n"));

console.log(`${rows.length} turn(s) in the last ${days} day(s) → plans/_chat-window.txt\n`);
for (const [day, list] of [...byDay.entries()].sort()) {
  const users = list.filter((r) => r.role === "user").length;
  const convs = new Set(list.map((r) => (r.conversation_id ?? "-").slice(0, 8)));
  console.log(`${day}: ${list.length} turns (${users} from him), ${convs.size} conversation(s)`);
}

console.log("\n--- everything he said ---------------------------------------------");
for (const r of rows.filter((x) => x.role === "user")) {
  console.log(`\n[${local(r.created_at)}]\n${print ? r.content : r.content.slice(0, 400)}`);
}
