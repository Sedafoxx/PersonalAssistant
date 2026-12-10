// One-off (2026-12-08): archive the near-duplicates in the pool, then write today's line from today's intention.
// ARCHIVE, NEVER DELETE: the sentences are his, and an archived row is one update away from coming back.
import { createServiceClient } from "../src/lib/supabase";
import { getAffirmations } from "../src/lib/affirmations";
import { getIntention } from "../src/lib/intention";
import { logicalDay } from "../src/lib/dates";
import { affirmationForToday, generateDayAffirmation, generateWeekGoals, nextWeekStart } from "../src/lib/affirmation-day";

const DUPLICATES = [
  "Ich bin dankbar für mich selbst — für meine Eigenschaften, mein Aussehen und dafür, dass ich toll bin.",
  "Ich bin dankbar für mich — für meine Fähigkeiten, mein Aussehen und mein Wesen.",
  "Ich darf stolz auf mich sein — auf meine Eigenschaften, mein Aussehen und alles, was mich ausmacht.",
];

async function main(): Promise<void> {
  const db = createServiceClient();

  const { data, error } = await db
    .from("affirmations")
    .update({ archived: true })
    .in("text", DUPLICATES)
    .eq("archived", false)
    .select("text");
  if (error) throw new Error(error.message);
  console.log(`archived now: ${(data ?? []).length}`);
  (data ?? []).forEach((r) => console.log(`  · ${(r as { text: string }).text}`));

  const { count } = await db
    .from("affirmations")
    .select("id", { count: "exact", head: true })
    .eq("archived", true);
  const live = await getAffirmations();
  console.log(`live: ${live.length} · archived: ${count ?? "?"}`);
  live.forEach((l, i) => console.log(`  ${i} ${l}`));

  const day = logicalDay();
  const intention = await getIntention(day);
  console.log(`\ntoday ${day} · intention: ${intention ? JSON.stringify({
    completed: intention.completed,
    impact: intention.impact,
    focus: intention.focus,
    not_today: intention.not_today,
  }) : "none"}`);

  const row = await generateDayAffirmation(day);
  console.log(`day_affirmations: ${row ? `${row.author} | ${row.text}` : "none (nothing to build on)"}`);

  // The week that is running now was written by Sunday 6.12. — backfill it the way the dispatcher would, so the block
  // above "This week" has something today. `nextWeekStart` is exercised here on purpose: Sunday 6.12. → Monday 7.12.
  const sunday = "2026-12-06";
  const key = nextWeekStart(sunday);
  console.log(`\nweek backfill: sunday ${sunday} → week_start ${key}`);
  const week = await generateWeekGoals(key, sunday);
  console.log(`week_goals: ${week ? `${week.weekStart} isCurrent=${week.isCurrent} | ${week.lines.join(" · ")}` : "none"}`);

  const view = await affirmationForToday(day);
  console.log(`\nview: source=${view.source} author=${view.author} count=${view.count} week=${view.week ? view.week.weekStart + " isCurrent=" + view.week.isCurrent + " (" + view.week.lines.length + " lines)" : "none"}`);
  console.log(`text: ${view.text}`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
