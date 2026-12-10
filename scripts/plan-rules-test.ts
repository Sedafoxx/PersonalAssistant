// THE PLAN'S FOUR NEW RULES, PINNED (2026-12-04).
//
// His complaints, verbatim: "the plan my day stuff is pretty random… when i say sth is done, the next day it comes
// again… nova should think okay which of those [weekly todos] fit into my day and maybe when in doubt, nova should be
// able to ask before setting the day plan."
//
// Behind them were four mechanical defects in `writePlan`, each visible in his own data:
//   1. "Teppich" and "Teppich kaufen" were two rows on one day — he had to say "nimm den doppelten termin raus";
//   2. a week todo he had DROPPED came back a day later ("Taxi 40100: Leute fragen + Ticket kaufen", archived 02.12.,
//      planned again 04.12.);
//   3. every block naming a streak was thrown away — so "ich muss noch 2 mal ins gym die woche" produced no gym block
//      at all, while an UNTIMED habit row would have been the thing his own spec forbade;
//   4. the week todos that did not fit were invisible to her, so she could never ask about them.
//
// Run: npm run plan:rules:test

import { createServiceClient } from "../src/lib/supabase";
import { writePlan, weekStart } from "../src/lib/day";
import { createGoal } from "../src/lib/goals";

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
  // A day far enough ahead that nothing here can touch his real plans or his real streaks.
  const day = shift(today, 40);
  const marker = `evalplan${Date.now().toString().slice(-6)}`;
  const streakTitle = `Eval-Streak ${marker}`;
  const weekTitle = `Eval-Woche ${marker}`;
  const weekTitle2 = `Eval-Woche2 ${marker}`;

  console.log(`fixtures on ${day} (marker ${marker})`);

  let goalId: string | null = null;
  const created: string[] = [];

  try {
    // A habit goal, so "a block that names a streak" can be tested at all.
    const goal = await createGoal({ title: streakTitle, kind: "habit", habit_target: 1 });
    goalId = goal.id;

    // Two week todos for the same week as the test day.
    for (const title of [weekTitle, weekTitle2]) {
      const { data, error } = await db
        .from("items")
        .insert({ type: "todo", title, status: "active", planned_week: weekStart(day) })
        .select("id")
        .single();
      if (error) throw new Error(`week fixture: ${error.message}`);
      created.push((data as { id: string }).id);
    }

    const titlesOnDay = async (): Promise<{ title: string; time: string | null; goal_id: string | null }[]> => {
      const { data } = await db
        .from("items")
        .select("title,planned_time,goal_id")
        .eq("type", "todo")
        .eq("planned_for", day)
        .neq("status", "archived");
      return ((data ?? []) as { title: string; planned_time: string | null; goal_id: string | null }[]).map((r) => ({
        title: r.title,
        time: r.planned_time,
        goal_id: r.goal_id,
      }));
    };

    // --- 1. one intention, one row -------------------------------------------------
    const dedupe = await writePlan(day, [
      { title: `Eval-Teppich ${marker}` },
      { title: `Eval-Teppich ${marker} kaufen` },
    ]);
    const teppich = (await titlesOnDay()).filter((r) => /Eval-Teppich/i.test(r.title));
    check(
      "1a. 'X' and 'X kaufen' in one plan are ONE row (his 'nimm den doppelten termin raus')",
      teppich.length === 1,
      `${teppich.length} row(s): ${teppich.map((r) => r.title).join(" | ")}`
    );
    check("1b. …and the second block is reported as kept, not as created", dedupe.kept.length >= 1, dedupe.kept.join(", ") || "none");

    // --- 2. the week todos that did not fit are NAMED -------------------------------
    const weekRun = await writePlan(day, [{ title: `Eval-Mittag ${marker}`, time: "12:00" }]);
    check(
      "2a. left_out_weeks names the open week todos that are not on the day",
      weekRun.leftOutWeeks.includes(weekTitle) && weekRun.leftOutWeeks.includes(weekTitle2),
      weekRun.leftOutWeeks.join(", ") || "(empty — she could never ask)"
    );
    const placed = await writePlan(day, [{ title: weekTitle }]);
    check(
      "2b. placing a week todo removes it from left_out_weeks",
      // `moved` counts too: the week row already exists, so planning it MOVES it onto the day instead of creating one.
      !placed.leftOutWeeks.includes(weekTitle) &&
        placed.created.length + placed.kept.length + placed.moved.length > 0,
      `${placed.leftOutWeeks.join(", ") || "(empty list)"} | wrote: ${
        [...placed.created, ...placed.kept, ...placed.moved].join(", ") || "NOTHING"
      }`
    );

    // --- 3. a DROPPED week todo is not resurrected ----------------------------------
    // Archive the week fixture the way the app does when he drops it, then try to plan it again.
    await db.from("items").update({ status: "archived" }).eq("title", weekTitle2).eq("type", "todo");
    const revive = await writePlan(day, [{ title: weekTitle2 }]);
    const revivedRows = (await titlesOnDay()).filter((r) => r.title === weekTitle2);
    check(
      "3a. a week todo he already dropped is NOT written again",
      revivedRows.length === 0,
      `${revivedRows.length} row(s)`
    );
    check(
      "3b. …and it is reported as left_out with the reason (not as a failure)",
      revive.leftOut.some((l) => l.title === weekTitle2) && revive.failures.length === 0,
      revive.leftOut.map((l) => l.title).join(", ") || "NOT REPORTED"
    );

    // --- 4. a streak block WITH a time is an appointment ----------------------------
    const timed = await writePlan(day, [{ title: streakTitle, time: "06:00", goal: streakTitle }]);
    const streakRows = (await titlesOnDay()).filter((r) => r.title === streakTitle);
    check(
      "4a. a TIMED block naming a streak IS written (his '2 mal ins gym die woche')",
      streakRows.length === 1 && streakRows[0].time === "06:00",
      streakRows.map((r) => `${r.title} ${r.time}`).join(", ") || "not written"
    );
    check(
      "4b. …without the goal link, so the next plan's streak sweep cannot erase it",
      streakRows.every((r) => r.goal_id === null),
      streakRows.map((r) => r.goal_id ?? "null").join(", ")
    );
    check("4c. …and it is not reported as a dropped streak", timed.droppedStreaks.length === 0, timed.droppedStreaks.map((d) => d.title).join(", ") || "none");

    const untimed = await writePlan(day, [{ title: streakTitle, goal: streakTitle }]);
    const streakRowsAfter = (await titlesOnDay()).filter((r) => r.title === streakTitle);
    check(
      "4d. but an UNTIMED streak block is still refused — streaks are flames, not tasks",
      untimed.droppedStreaks.some((d) => d.title === streakTitle) && streakRowsAfter.length === 1,
      untimed.droppedStreaks.map((d) => d.title).join(", ") || "NOT REFUSED"
    );
  } finally {
    // Everything this test created, gone — by marker, so a half-written fixture cannot leak either.
    const { data: leftovers } = await db.from("items").select("id").ilike("title", `%${marker}%`);
    for (const row of (leftovers ?? []) as { id: string }[]) created.push(row.id);
    if (created.length) await db.from("items").delete().in("id", created);
    if (goalId) await db.from("goals").delete().eq("id", goalId);

    const { data: remaining } = await db.from("items").select("id").ilike("title", `%${marker}%`);
    const left = (remaining ?? []).length;
    check("5. every fixture is removed", left === 0, `${left} row(s) left`);
    console.log(`\n${passed} passed, ${failed} failed`);
    process.exit(failed === 0 ? 0 : 1);
  }
}

main().catch(async (err) => {
  console.error("plan rules test crashed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
