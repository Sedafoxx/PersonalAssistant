#!/usr/bin/env node
// Throwaway: what was actually SAID in the last few days, so an improvement review reads the
// conversation instead of inferring it from counts.
//
// Writes the FULL window to plans/_chat-window.txt (plans/ is gitignored) and prints a compact
// summary: per day, how many turns, and every USER message in full — the user's own words are the
// signal about what the app made hard.
//
// Run: node --env-file=.env.local scripts/_probe-chat-window.mjs [--days=2] [--print]
//
// --days counts APP-DAYS (04:00 boundary), the same unit the chat's day dividers use, so "the last 2
// days" here means exactly what the label in the app means. The default is 2: a review needs the day
// he is asking about and the one before it, not the whole thread.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

for (const line of readFileSync(new URL("../.env.local", import.meta.url), "utf8").split("\n")) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
  if (m) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}

const args = process.argv.slice(2);
const days = Number(args.find((a) => a.startsWith("--days="))?.slice(7) ?? 2);
const print = args.includes("--print");

// THE APP'S OWN DAY: logicalDay() starts a day at 04:00, so a turn at 01:30 belongs to the day that
// is ending. That is the boundary the chat's dividers use; this probe now uses the same one instead of
// a raw 24-hour window that splits a night at midnight.
const APP_DAY_OFFSET_MS = 4 * 3600 * 1000;
const appDayOf = (ms) =>
  new Date(ms - APP_DAY_OFFSET_MS).toLocaleDateString("sv-SE", { timeZone: "Europe/Vienna" });

const startApp = appDayOf(Date.now() - (days - 1) * 86400000);

const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

// Fetch a day WIDER than asked, then cut on the app-day. The extra day is cheap, and it removes all
// SQL/DST boundary arithmetic — the filter below is the one rule that decides what "last N days" is.
const { data, error } = await db
  .from("chat_messages")
  .select("conversation_id,role,content,created_at")
  .gte("created_at", new Date(Date.now() - (days + 1) * 86400000).toISOString())
  .order("created_at", { ascending: true });
if (error) {
  console.error(error.message);
  process.exit(1);
}

const rows = (data ?? []).filter((r) => appDayOf(new Date(r.created_at).getTime()) >= startApp);
// Vienna local time, the zone the whole app uses.
const local = (iso) => new Date(iso).toLocaleString("sv-SE", { timeZone: "Europe/Vienna" });

const byDay = new Map();
for (const r of rows) {
  const day = appDayOf(new Date(r.created_at).getTime());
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
