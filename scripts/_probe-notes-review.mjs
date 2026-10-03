// HIS NOTES, IN FULL — so "what is not implemented yet" can be answered from the text rather than from
// the titles. Read-only.
//
// They are `items` rows of type 'note' now: the 39 that used to be 'idea' plus the 1 that was already a
// note (merged 2026-10-03, migration 0043). Anything with a title is printed with its content, newest
// last, plus the AI-generated feature suggestions from the `suggestions` table — a DIFFERENT store, kept
// separate here because they were written by the app, not by him.
//
// Run: node --env-file=.env.local scripts/_probe-notes-review.mjs

import { createClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? process.env.SUPABASE_URL;
const key =
  process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_SERVICE_KEY ?? process.env.SUPABASE_KEY;
if (!url || !key) {
  console.error("No Supabase url/service key in the environment.");
  process.exit(1);
}

const db = createClient(url, key, { auth: { persistSession: false } });
const now = Date.now();
const age = (iso) => Math.max(0, Math.floor((now - Date.parse(iso)) / 86_400_000));

const { data: notes, error } = await db
  .from("items")
  .select("id,title,content,status,tags,created_at,updated_at,goal_id")
  .eq("type", "note")
  .order("created_at", { ascending: true });
if (error) {
  console.error("notes read failed:", error.message);
  process.exit(1);
}

console.log(`\n########## HIS NOTES: ${notes.length} ##########`);
for (const n of notes) {
  const body = (n.content ?? "").replace(/\r/g, "").trim();
  console.log(`\n--- [${age(n.created_at)}d] ${n.title}  (${n.status}${n.goal_id ? ", linked to a goal" : ""})`);
  if (n.tags?.length) console.log(`    tags: ${n.tags.join(", ")}`);
  if (body) console.log(body);
  else console.log("    (no content)");
}

// The app's OWN suggestions. Not his notes — generated from usage data — but they are feature ideas in
// the same mind, so they are worth seeing side by side. Written suggestions.ts, tracked in `suggestions`.
const { data: sugg } = await db
  .from("suggestions")
  .select("title,status,category,created_at")
  .order("created_at", { ascending: true });
if (sugg?.length) {
  console.log(`\n########## THE APP'S OWN FEATURE SUGGESTIONS: ${sugg.length} ##########`);
  for (const s of sugg) console.log(`  [${s.status}] (${s.category ?? "-"}) ${s.title}`);
}

console.log(`\n########## COUNTS ##########`);
console.log(`  notes: ${notes.length}`);
if (sugg?.length) {
  const byStatus = {};
  for (const s of sugg) byStatus[s.status] = (byStatus[s.status] ?? 0) + 1;
  for (const [k, v] of Object.entries(byStatus)) console.log(`  suggestions ${k}: ${v}`);
}
