// One-off repair (2026-12-09, 22:40–22:42): he asked for a line in his WEEK block, she wrote into his daily pool
// (twice), and archived a SECOND goal he never asked to remove.
//
//   1. the two pool lines from tonight go back to archived (never deleted — they are sentences, not errors),
//   2. the one he MEANT goes into this week's block above "This week",
//   3. "Mit Gleichgesinnten connecten" goes back to active: he asked for "the social momentum streak", singular.
import { createServiceClient } from "../src/lib/supabase";
import { appendWeekGoal, getWeekGoals } from "../src/lib/affirmation-day";
import { logicalDay } from "../src/lib/dates";

const POOL_TONIGHT = [
  "Ich grüße jeden Tag drei neue Menschen — kleiner Schwung, echte Verbindung.",
  "Ich gehe proaktiv auf Menschen zu — kleine Schritte, echte Verbindungen.",
];

const WEEK_LINE = "Ich gehe proaktiv auf Menschen zu — kleine Schritte, echte Verbindungen.";

const WRONGLY_ARCHIVED = "Mit Gleichgesinnten connecten"; // he said "the social momentum streak", not both

async function main(): Promise<void> {
  const db = createServiceClient();
  const day = logicalDay();

  const { data: archived, error } = await db
    .from("affirmations")
    .update({ archived: true })
    .in("text", POOL_TONIGHT)
    .eq("archived", false)
    .select("text");
  if (error) throw new Error(error.message);
  console.log(`archived from the daily pool: ${(archived ?? []).length}`);
  for (const r of (archived ?? []) as { text: string }[]) console.log(`  · ${r.text}`);

  const written = await appendWeekGoal(WEEK_LINE, day);
  console.log(`\nweek ${written.weekStart}: ${JSON.stringify(written.lines)}`);
  console.log(`  before: ${JSON.stringify(written.previous)}`);
  console.log(`  dropped: ${JSON.stringify(written.dropped)}`);

  const { data: restored } = await db
    .from("goals")
    .update({ status: "active" })
    .eq("title", WRONGLY_ARCHIVED)
    .select("title,status");
  console.log(`\nrestored goal: ${JSON.stringify(restored)}`);

  const now = await getWeekGoals(day);
  console.log(`\nread back (Today block): ${now ? now.weekStart + " isCurrent=" + now.isCurrent + " → " + now.lines.join(" · ") : "none"}`);

  const live = await db.from("affirmations").select("text").eq("archived", false);
  console.log(`\ndaily pool live: ${(live.data ?? []).length}`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
