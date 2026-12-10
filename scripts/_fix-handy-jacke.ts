// One-off: "Handy in Jacke" becomes the habit he described — a DAILY streak that rests on Sat/Sun.
//
// His words (2026-12-06): "dieses Handy in die Jacke, das ist gerade bei 3 von 5 und ich glaube, es wird erst als
// Wochenstreak gezählt, wenn ich alle 5 von 5 mache, aber eigentlich ist es eine Tagesstreak, die einfach am
// Samstag und Sonntag pausiert oder nicht? Also eigentlich brauchen wir eine andere Mechanik."
//
// Before: period=week, target=5 → nothing counted until the week was over, and the streak counted WEEKS.
// After:  period=day,  target=null, rest_days={0,6} → the streak counts weekdays, the weekend is skipped, and the
// number becomes "diese Woche 3/5" (three of the five ACTIVE days).

import { createServiceClient } from "../src/lib/supabase";
import { getHabitSummaries, habitLine } from "../src/lib/habits";
import { logicalDay } from "../src/lib/dates";

async function main(): Promise<void> {
  const db = createServiceClient();
  const { data: goals } = await db.from("goals").select("id,title,habit_period,habit_target").ilike("title", "%Handy%");
  if (!goals?.length) {
    console.error("no 'Handy in Jacke' goal found");
    process.exit(1);
  }
  for (const g of goals as { id: string; title: string; habit_period: string; habit_target: number | null }[]) {
    console.log(`before: ${g.title} · period=${g.habit_period} target=${g.habit_target}`);
    const { error } = await db
      .from("goals")
      .update({ habit_period: "day", habit_target: null, habit_rest_days: [0, 6], updated_at: new Date().toISOString() })
      .eq("id", g.id);
    if (error) throw new Error(error.message);
  }
  const ids = (goals as { id: string }[]).map((g) => g.id);
  const summaries = await getHabitSummaries(ids, logicalDay());
  console.log("\nafter:");
  for (const id of ids) {
    const s = summaries.get(id);
    if (!s) continue;
    console.log(`  streak=${s.streak} period=${s.period} restDays=${JSON.stringify(s.restDays)}`);
    console.log(`  weekDone=${s.weekDone} weekActiveDays=${s.weekActiveDays} restToday=${s.restToday}`);
    console.log(`  line: ${habitLine(s)}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
