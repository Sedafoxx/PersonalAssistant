// THE DETAIL OF A DAY BELONGS TO THE DAY (2026-12-05).
//
// His question — "kannst du in den chats nachschauen was wir am chest tag letzte woche gemacht haben? wir haben fix min
// 4 übungen gemacht" — got the honest answer "die vierte fehlt bei mir", because `goal_evidence` could say THAT a day
// counted and nothing about WHAT happened. The tool schema even declared a `note` property; the implementation dropped
// it silently. This pins the round trip: the note is stored with the day, comes back in the habit summary, and a second
// note for the same day REPLACES it instead of piling up.
//
// Run: npm run habit:note:test

import { createServiceClient } from "../src/lib/supabase";
import { getHabitSummaries, habitLine, recordEvidence } from "../src/lib/habits";
import { createGoal } from "../src/lib/goals";
import { TOOL_DEFINITIONS } from "../src/lib/claude-tools";

let passed = 0;
let failed = 0;

function check(name: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (ok) passed++;
  else failed++;
}

function shift(day: string, delta: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

async function main(): Promise<void> {
  const db = createServiceClient();
  const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Vienna" });
  // A day far enough ahead that this cannot touch a real streak.
  const day = shift(today, 45);
  const marker = `evalnote${Date.now().toString().slice(-6)}`;
  let goalId: string | null = null;
  let weekGoalId: string | null = null;

  try {
    const goal = await createGoal({ title: `Eval-Note ${marker}`, kind: "habit" });
    goalId = goal.id;

    const first = await recordEvidence({
      goalId: goal.id,
      source: "manual",
      sourceRef: day,
      day,
      note: "Legs: 12×40, 12×50, 12×70, Core Crunch 3×12 @ 17,5",
    });
    check("1. the day is recorded", first === true, String(first));

    const stored = await getHabitSummaries([goal.id]);
    const notes = stored.get(goal.id)?.recentNotes ?? [];
    check(
      "2. …and its NOTE comes back with the summary (the dated answer to 'what did I do?')",
      notes.length === 1 && notes[0].day === day && /Core Crunch/.test(notes[0].note),
      notes.map((n) => `${n.day}: ${n.note}`).join(" | ") || "(no note)"
    );

    // A second statement about the SAME day must correct the note, not add a second one.
    await recordEvidence({
      goalId: goal.id,
      source: "manual",
      sourceRef: day,
      day,
      amount: 2,
      note: "Legs: 12×40–70, Core Crunch, Wadenheben, Beinbeuger",
    });
    const after = (await getHabitSummaries([goal.id])).get(goal.id);
    const afterNotes = after?.recentNotes ?? [];
    check(
      "3. a second note for the same day REPLACES the first (one day, one note)",
      afterNotes.length === 1 && /Wadenheben/.test(afterNotes[0].note),
      afterNotes.map((n) => n.note).join(" | ") || "(none)"
    );
    check(
      "4. …and the day still counts ONCE (the identity is the day, as before)",
      after?.total === 1,
      `total ${after?.total ?? "?"}`
    );

    const { data: row } = await db
      .from("goal_evidence")
      .select("note")
      .eq("goal_id", goal.id)
      .eq("day", day)
      .maybeSingle();
    check(
      "5. the note is stored on the EVIDENCE row, next to the day",
      typeof (row as { note: string | null } | null)?.note === "string",
      (row as { note: string | null } | null)?.note?.slice(0, 60) ?? "(none)"
    );

    // --- the WEEKLY number: "ich muss noch 2 mal ins gym die woche" (2026-12-05) ---------
    //
    // A weekly goal counts days inside the CURRENT week, so the honest answer to his sentence is "1 of 3", not a
    // streak. Two consecutive days from a Monday, so they are in the same week whatever today is.
    const base = shift(today, 60);
    const monday = shift(base, (8 - new Date(`${base}T00:00:00Z`).getUTCDay()) % 7);
    const tuesday = shift(monday, 1);
    const weekGoal = await createGoal({
      title: `Eval-Woche ${marker}`,
      kind: "habit",
      habit_period: "week",
      habit_target: 3,
    });
    weekGoalId = weekGoal.id;
    await recordEvidence({ goalId: weekGoal.id, source: "manual", sourceRef: monday, day: monday });
    await recordEvidence({ goalId: weekGoal.id, source: "manual", sourceRef: tuesday, day: tuesday });
    const weekSummary = (await getHabitSummaries([weekGoal.id], tuesday)).get(weekGoal.id);
    check(
      "6. a WEEKLY goal counts the days of the current period (2 of 3 done)",
      weekSummary?.periodDone === 2,
      `periodDone ${weekSummary?.periodDone ?? "?"}`
    );
    check(
      "7. …and the habit line says it, so 'dir fehlen noch 2 diese Woche' stops being a guess",
      !!weekSummary && /diese Woche 2\/3/.test(habitLine(weekSummary)),
      weekSummary ? habitLine(weekSummary) : "(no summary)"
    );

    // --- 8. THE RULE SHE HAS TO READ (2026-12-06) -----------------------------------------------
    // Today's real session proved the mechanism works and the BEHAVIOUR did not: `log_streak_day` fired once at
    // 11:42 (the moment the week hit 3/3) with one machine, and never again — so the row said "Adduktor 3×12 @
    // 40 kg" while the session was four exercises. The instruction to call it AT THE END with the whole session
    // has to live where she reads it: the tool description, not a comment.
    const streakTool = TOOL_DEFINITIONS.find((t) => t.function.name === "log_streak_day");
    const streakText = `${streakTool?.function.description ?? ""} ${
      JSON.stringify(streakTool?.function.parameters ?? {})
    }`;
    check(
      "8. the tool says a workout is ONE day, not one call per machine — and that a second call replaces the note",
      /ONE DAY, NOT ONE CALL PER MACHINE/.test(streakText) && /REPLACES the/.test(streakText),
      streakTool ? `${streakText.length} chars of instruction` : "log_streak_day MISSING"
    );
    check(
      "9. and the note field asks for the WHOLE session at the end",
      /WHOLE session here/.test(streakText),
      /replaces this note/.test(streakText) ? "the replacement is named too" : "replacement NOT named"
    );
  } finally {
    for (const id of [goalId, weekGoalId].filter(Boolean) as string[]) {
      await db.from("goal_evidence").delete().eq("goal_id", id);
      await db.from("goals").delete().eq("id", id);
    }
    const { data: left } = await db.from("goals").select("id").ilike("title", `%${marker}%`);
    check("6. the fixture is removed", (left ?? []).length === 0, `${(left ?? []).length} row(s) left`);
    console.log(`\n${passed} passed, ${failed} failed`);
    process.exit(failed === 0 ? 0 : 1);
  }
}

main().catch((err) => {
  console.error("habit note test crashed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
