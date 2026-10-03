// MERGING "idea" INTO "note" — what is actually in the data before I touch it.
//
// He said: "merge notes and ideas into just notes. i dont need to distinguish those 2."
// The type is easy to remove. The question the type was ANSWERING is not: two features read
// `type='idea'` as a signal —
//   - the backlog's "Ideas captured but never turned into a step" (a nudge, in the chat context
//     and in the list_backlog tool), and
//   - the feed's "## Captured ideas" section (interests, in the feed prompt).
// Both die with the type. Whether they should be re-pointed at ALL notes depends on how many notes
// there are: re-pointing a 6-note list is faithful to the merge, re-pointing a 300-note list turns a
// nudge into a wall of reference material. So: count first, decide with the number in hand.
//
// Read-only. Run: node --env-file=.env.local scripts/_probe-note-merge.mjs

import { createClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? process.env.SUPABASE_URL;
const key =
  process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_SERVICE_KEY ?? process.env.SUPABASE_KEY;

if (!url || !key) {
  console.error("No Supabase url/service key in the environment (checked NEXT_PUBLIC_SUPABASE_URL,");
  console.error("SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_SERVICE_KEY, SUPABASE_KEY).");
  process.exit(1);
}

const db = createClient(url, key, { auth: { persistSession: false } });

const { data, error } = await db
  .from("items")
  .select("id,type,status,title,created_at")
  .order("created_at", { ascending: true });
if (error) {
  console.error("items read failed:", error.message);
  process.exit(1);
}

const rows = data ?? [];
const now = Date.now();
const ageDays = (iso) => Math.max(0, Math.floor((now - Date.parse(iso)) / 86_400_000));

const byType = {};
for (const r of rows) byType[r.type] = (byType[r.type] ?? 0) + 1;

console.log(`\n=== ITEM TYPES IN THE TABLE (${rows.length} rows) ===`);
for (const [t, n] of Object.entries(byType).sort((a, b) => b[1] - a[1])) {
  console.log(`  ${String(n).padStart(5)}  ${t}`);
}

const active = (t) => rows.filter((r) => r.type === t && r.status === "active");
const ideas = active("idea");
const notes = active("note");

console.log(`\n=== WHAT THE MERGE MOVES ===`);
console.log(`  active ideas -> notes: ${ideas.length}`);
console.log(`  active notes (already): ${notes.length}`);
console.log(`  a re-pointed backlog group would list: ${notes.length + ideas.length}`);

console.log(`\n=== THE ACTIVE IDEAS, oldest first (title, age) ===`);
for (const i of ideas.slice(0, 30)) {
  console.log(`  ${String(ageDays(i.created_at)).padStart(4)}d  ${i.title.slice(0, 70)}`);
}
if (ideas.length > 30) console.log(`  …and ${ideas.length - 30} more`);

console.log(`\n=== A SAMPLE OF THE ACTIVE NOTES (what a re-pointed nudge would add) ===`);
for (const n of notes.slice(0, 15)) {
  console.log(`  ${String(ageDays(n.created_at)).padStart(4)}d  ${n.title.slice(0, 70)}`);
}
if (notes.length > 15) console.log(`  …and ${notes.length - 15} more`);

// The answer to the decision, printed rather than computed in my head.
const volume = notes.length + ideas.length;
console.log(`\n=== THE CALL ===`);
console.log(
  volume <= 40
    ? `  ${volume} note-shaped rows total: re-pointing the two signals at notes is faithful to the merge and stays readable.`
    : `  ${volume} note-shaped rows total: re-pointing would bury a nudge under reference material — drop the two signals and say so.`
);
