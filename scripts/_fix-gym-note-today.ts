// One-off repair: today's gym day in the LEDGER said one machine, because `log_streak_day` fired once, mid-session,
// exactly when the week hit 3/3 — and never again at the end. The whole session existed in a note item and four
// facts, i.e. everywhere except the row that answers "what did I do that day".
//
// His ask (2026-12-06): "can you clean that up then? and let nova know or sth?"
// This is the "clean up": the note on today's evidence row becomes the session. It goes through recordEvidence, so
// the unique (goal, source, source_ref) row is UPDATED — no new day, no new row, streak untouched.

import { getGoals } from "../src/lib/goals";
import { recordEvidence, getHabitSummaries, habitLine } from "../src/lib/habits";
import { logicalDay } from "../src/lib/dates";

const SESSION =
  "Beinpresse 3×12 @ 90 kg · Adduktor 3×12 @ 40 kg · Abdominal Crunch 3×12 @ 27,5 kg · " +
  "Standing Leg Curl 6,25 kg · Gewicht 63,1 kg";

async function main(): Promise<void> {
  const day = logicalDay();
  const goals = await getGoals("active");
  const gym = goals.find((g) => /muskeln|gym|kraft|fitness/i.test(g.title) && g.kind !== "tree");
  if (!gym) {
    console.error("no gym goal found");
    process.exit(1);
  }
  console.log(`goal: ${gym.title} (${gym.id.slice(0, 8)}) · day: ${day}`);
  console.log(`note: ${SESSION} (${SESSION.length} chars)`);

  const added = await recordEvidence({
    goalId: gym.id,
    source: "manual",
    sourceRef: day,
    day,
    note: SESSION,
  });
  console.log(added ? "a NEW day was recorded (unexpected)" : "the existing day's note was replaced");

  const s = (await getHabitSummaries([gym.id])).get(gym.id);
  console.log(`line: ${s ? habitLine(s) : "(none)"}`);
  console.log(`recentNotes: ${JSON.stringify(s?.recentNotes ?? [])}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
