// Fix the two duplications he pointed at on 2026-10-12, on the day they are on.
//
// HIS WORDS: "the todos were created in 2 ways like Morgensport and sth else. there were old todos that
// were not automatically cleaned so I had to request for that."
//
// WHAT TODAY'S ROWS ACTUALLY SHOW (measured before writing this):
//   * FOUR rows named "Gesund essen": the habit row, plus the three MEAL blocks of the morning plan —
//     09:00, 12:00, 18:30 — which the model titled after the habit goal instead of after the meal. The
//     conversation promised "Frühstück: Haferflocken…", "Mittagessen: Kichererbsen-Curry…", "Abendessen:
//     Wrap mit Tofu…", so the rows are retitled to what he was TOLD. Nothing is invented here: every word
//     comes from that morning's own reply, read back from the chat log.
//   * "Morgensport" (07:30) beside the habit row "Morgens Sport machen" — one intention, two rows. The
//     habit row survives (it carries the goal link and therefore the streak evidence), the plan's twin is
//     removed AFTER its XP has been moved onto the survivor, exactly like dedupe-day-tasks.ts does.
//
// Idempotent: a second run finds nothing to do. Dry run by default.
//
// Run: node --env-file=.env.local --import tsx scripts/fix-day-duplicates.ts [--apply]
import { createServiceClient } from "../src/lib/supabase";
import { localDay, updateDayTask } from "../src/lib/day";

const APPLY = process.argv.includes("--apply");

/** What the morning plan promised, by time — taken from his own chat, not from my imagination. */
const MEAL_BY_TIME: Record<string, string> = {
  "09:00": "Frühstück: Haferflocken mit Banane und Walnüssen",
  "12:00": "Mittagessen: Kichererbsen-Curry mit Spinat und Reis",
  "18:30": "Abendessen: Wrap mit Tofu, Gurke und getrockneten Tomaten",
};

async function main(): Promise<void> {
  const db = createServiceClient();
  const day = process.argv.find((a) => /^\d{4}-\d{2}-\d{2}$/.test(a)) ?? localDay();
  console.log(`${APPLY ? "APPLYING" : "DRY RUN (add --apply)"} — ${day}\n`);

  const { data } = await db
    .from("items")
    .select("id,title,status,planned_time,tags,goal_id,xp_awarded,planned_for")
    .eq("type", "todo")
    .eq("planned_for", day)
    .order("planned_time", { ascending: true, nullsFirst: true });

  const rows = (data ?? []) as {
    id: string;
    title: string;
    status: string;
    planned_time: string | null;
    tags: string[] | null;
    goal_id: string | null;
    xp_awarded: number | null;
  }[];
  console.log(`${rows.length} row(s) on the day.`);

  // --- 1. the meal blocks wearing the habit's name --------------------------
  for (const row of rows) {
    const time = (row.planned_time ?? "").slice(0, 5);
    const wanted = MEAL_BY_TIME[time];
    if (!wanted) continue;
    if (row.title.trim().toLowerCase() !== "gesund essen") continue;
    if ((row.tags ?? []).includes("habit")) continue; // the habit row itself, never touched
    console.log(`  retitle ${time}  "${row.title}"  →  "${wanted}"`);
    if (APPLY) await updateDayTask(row.id, { title: wanted });
  }

  // --- 2. the plan's twin beside the habit's own row ------------------------
  const habitRow = rows.find((r) => (r.tags ?? []).includes("habit") && /sport/i.test(r.title));
  const twins = rows.filter(
    (r) => /^morgensport$/i.test(r.title.trim()) && !(r.tags ?? []).includes("habit")
  );
  if (habitRow && twins.length) {
    for (const twin of twins) {
      const xp = (twin.xp_awarded ?? 0) + (habitRow.xp_awarded ?? 0);
      console.log(
        `  merge  "${twin.title}" (${twin.planned_time?.slice(0, 5) ?? "--:--"}) into "${habitRow.title}" ` +
          `— time ${twin.planned_time?.slice(0, 5) ?? "-"}, xp ${twin.xp_awarded ?? 0} → ${xp}`
      );
      if (APPLY) {
        await updateDayTask(habitRow.id, {
          planned_time: twin.planned_time ?? undefined,
          title: habitRow.title,
        });
        // XP first, then remove the twin: his level must not drop because of a cleanup.
        await db.from("items").update({ xp_awarded: xp }).eq("id", habitRow.id);
        await db.from("items").delete().eq("id", twin.id);
      }
    }
  } else {
    console.log("  no plan twin beside the habit row");
  }

  // --- 3. verify or report ---------------------------------------------------
  const { data: after } = await db
    .from("items")
    .select("title,status,planned_time,tags")
    .eq("type", "todo")
    .eq("planned_for", day)
    .neq("status", "archived");
  const titles = (after ?? []).map((r) => r.title.trim().toLowerCase());
  const dupes = titles.filter((t, i) => titles.indexOf(t) !== i);
  console.log(
    `\n${APPLY ? "after" : "would be"}: ${titles.length} open row(s), duplicates: ` +
      `${dupes.length ? [...new Set(dupes)].join(", ") : "none"}`
  );
}

void main();
