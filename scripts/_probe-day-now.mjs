// Throwaway: WHAT IS ON TODAY'S PLAN RIGHT NOW?
//
// The eval planned into his real day twice before the fixture existed (it had none, so it judged his blocks as
// duplicates and left its own behind). This prints the day so the difference between HIS plan and the eval's
// leftovers is visible, row by row, with the creation time.

import { createClient } from "@supabase/supabase-js";

const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY);

const day = "2026-10-21";
const { data, error } = await db
  .from("items")
  .select("id,title,status,day_time,created_at")
  .eq("planned_for", day)
  .order("created_at");

if (error) {
  console.log("ERR", error.message);
  process.exit(1);
}

const rows = data ?? [];
console.log(`=== ${day}: ${rows.length} row(s) ===`);
for (const r of rows) {
  console.log(`${String(r.created_at).slice(11, 19)}Z  ${String(r.day_time ?? "--:--").slice(0, 5)}  ${r.status.padEnd(9)} ${r.title}`);
}

const counts = new Map();
for (const r of rows) {
  const k = r.title.trim().toLowerCase();
  counts.set(k, (counts.get(k) ?? 0) + 1);
}
const dupes = [...counts.entries()].filter(([, n]) => n > 1);
console.log(dupes.length ? `\nDUPLICATE TITLES: ${dupes.map(([t, n]) => `${t} ×${n}`).join(", ")}` : "\nno duplicate titles");
