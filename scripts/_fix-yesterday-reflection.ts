// Repair: tonight's save_reflection(day:"yesterday") wrote the 16.12 reflection onto the 15.12 as well, because
// "yesterday" was computed from the LOGICAL day (which before 04:00 is already the day that just ended).
// Only rows CREATED in that turn's window (23:40-23:45 UTC on 16.12) are touched; a row that existed before is
// reported and left alone.
// Run: node --env-file=.env.local --import tsx scripts/_fix-yesterday-reflection.ts [--apply]
import { createServiceClient } from "../src/lib/supabase";

const STRAY_DAY = "2026-12-15";
const FROM = "2026-12-16T23:40:00.000Z";
const TO = "2026-12-16T23:45:00.000Z";

async function main(): Promise<void> {
  const apply = process.argv.includes("--apply");
  const db = createServiceClient();

  const refl = await db.from("daily_reflections").select("*").eq("day", STRAY_DAY);
  if (refl.error) throw new Error(refl.error.message);
  const rows = (refl.data ?? []) as Record<string, unknown>[];
  console.log(`daily_reflections ${STRAY_DAY}: ${rows.length} row(s)`);
  for (const r of rows) {
    const upd = String(r.updated_at ?? r.created_at ?? "");
    const stray = upd >= FROM && upd <= TO;
    console.log(`  ${String(r.id).slice(0, 8)}  updated ${upd}  ${stray ? "STRAY (this turn)" : "pre-existing — leave"}`);
    console.log(`     went_well: ${String(r.went_well ?? "").slice(0, 100)}`);
    if (stray && apply) {
      const del = await db.from("daily_reflections").delete().eq("id", r.id);
      if (del.error) throw new Error(del.error.message);
      console.log("     → deleted");
    }
  }

  const chk = await db.from("coach_checkins").select("*").eq("day", STRAY_DAY);
  if (chk.error) throw new Error(chk.error.message);
  console.log(`\ncoach_checkins ${STRAY_DAY}: ${(chk.data ?? []).length} row(s)`);
  for (const c of (chk.data ?? []) as Record<string, unknown>[]) {
    const upd = String(c.updated_at ?? "");
    const stray = upd >= FROM && upd <= TO;
    console.log(`  kind=${String(c.kind)} mood=${c.mood ?? "-"} updated ${upd} ${stray ? "STRAY" : ""}`);
    if (stray && apply) {
      const del = await db.from("coach_checkins").delete().eq("kind", c.kind).eq("day", STRAY_DAY);
      if (del.error) throw new Error(del.error.message);
      console.log("     → deleted");
    }
  }
  console.log(apply ? "\napplied" : "\ndry run — pass --apply to delete");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
