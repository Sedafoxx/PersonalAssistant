// WHAT HAS THE PHONE ACTUALLY SENT? Read-only, so it can be run at any moment to answer exactly that.
//
// Written for the moment he asks "do you see it?": the honest answer is a dump of what is stored, in the
// order it arrived, including the fields that decide whether the data is USABLE — the timezone offset (his
// hour, not the server's) and the day it was filed under.
//
// Run: node --env-file=.env.local scripts/_probe-phone.mjs

import { createClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? process.env.SUPABASE_URL;
const key =
  process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_SERVICE_KEY ?? process.env.SUPABASE_KEY;
if (!url || !key) {
  console.error("No Supabase url/service key in the environment.");
  process.exit(1);
}

const db = createClient(url, key, { auth: { persistSession: false } });

const { data, error, count } = await db
  .from("app_usage_sessions")
  .select("package,app_label,started_at,ended_at,duration_seconds,tz_offset_minutes,day,created_at", {
    count: "exact",
  })
  .order("created_at", { ascending: false })
  .limit(15);

if (error) {
  console.error("read failed:", error.message);
  process.exit(1);
}

console.log(`\nrows in app_usage_sessions: ${count ?? "?"}`);
if (!data || data.length === 0) {
  console.log("\nNOTHING HAS ARRIVED YET.");
  console.log("  · if the app shows an error, that text is the cause (401 = wrong token, 503 = not configured)");
  console.log("  · if the app shows 'no Usage access yet', the permission is not granted");
  console.log("  · if the app shows a recent time under 'Last upload', then the upload left the phone and the");
  console.log("    server rejected it — compare the token, character by character");
  process.exit(0);
}

console.log(`\n=== THE 15 MOST RECENTLY RECEIVED ROWS ===`);
for (const r of data) {
  const mins = Math.round((r.duration_seconds ?? 0) / 60);
  const tz = r.tz_offset_minutes === null ? "tz=?" : `tz=${r.tz_offset_minutes >= 0 ? "+" : ""}${r.tz_offset_minutes}`;
  console.log(
    `  ${String(r.started_at).slice(0, 16).replace("T", " ")}  ${String(r.app_label ?? r.package).slice(0, 24).padEnd(24)}` +
      `  ${String(mins).padStart(4)} min  ${tz}  day=${r.day}`
  );
}

// A session with no end is the app that was in front when the upload ran — the "right now" row.
const open = data.find((r) => r.ended_at === null);
console.log(`\nstill open at upload time: ${open ? (open.app_label ?? open.package) : "none"}`);

const byLabel = new Map();
for (const r of data) {
  const label = r.app_label ?? r.package;
  byLabel.set(label, (byLabel.get(label) ?? 0) + (r.duration_seconds ?? 0));
}
const top = [...byLabel.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
console.log(`\n=== TOP APPS IN THIS WINDOW ===`);
for (const [label, seconds] of top) {
  console.log(`  ${label.padEnd(24)} ${Math.round(seconds / 60)} min`);
}

console.log(`\n=== WHAT THIS PROVES ===`);
console.log(
  data.some((r) => r.tz_offset_minutes !== null)
    ? "  the phone sent its timezone offset, so the hours in a summary are HIS hours"
    : "  NO offset arrived — the summary would fall back to USAGE_TZ (a guess about where he was)"
);
console.log(
  data.every((r) => r.day !== null)
    ? "  every row has a day, so 'today' means the same thing on both sides"
    : "  a row has no day — that needs fixing before any summary is trusted"
);
