// Checks for HABIT GOALS and the evidence ledger behind their streaks.
//
// The bug this comes from (2026-09-22): a habit's counter sat at 0 forever because its proof
// lived in a table nothing counted. The answer he gave — "every source should be tracked" —
// means the streak is the UNION of every kind of evidence, so the properties worth locking are:
//   1. one day from two sources counts once (the union, not a sum);
//   2. recording the same event twice is harmless (the ledger is idempotent);
//   3. a mis-tick takes the evidence back;
//   4. the streak follows the same "ending today or yesterday" rule as the reflection streak;
//   5. progress is DERIVED from the ledger, so it can never drift from the days it counts.
//
// Run: npm run habits:test
import { readFileSync } from "node:fs";
import { createServiceClient } from "../src/lib/supabase";
import {
  countingDays,
  countingKeys,
  streakFrom,
  streakFromKeys,
  weekIndex,
  recordEvidence,
  removeEvidence,
  getHabitDays,
  getHabitSummary,
  daysInWindow,
  shiftDay,
  isRestDay,
  latestActiveDay,
  activeDaysInWeek,
  keptInPeriod,
  habitLine,
} from "../src/lib/habits";
import { createGoal, updateGoal, getGoals, deleteGoal, incrementGoalProgress } from "../src/lib/goals";
import { createMilestone, toggleMilestone, getMilestones } from "../src/lib/milestones";
import { upsertReflection } from "../src/lib/reflection";
import { logicalDay } from "../src/lib/dates";
import { clearStreakTodos } from "../src/lib/day";

const db = createServiceClient();
const marker = `habit-test-${Date.now()}`;

let checks = 0;
let failures = 0;

function check(name: string, ok: boolean, detail = ""): void {
  checks++;
  if (ok) {
    console.log(`  PASS  ${name}`);
    return;
  }
  failures++;
  console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
}

async function main(): Promise<void> {
  console.log("habit streaks + evidence\n");

  const today = logicalDay();
  const y = shiftDay(today, -1);
  const d2 = shiftDay(today, -2);
  const d4 = shiftDay(today, -4);

  // --- 1. the streak rule (pure) -------------------------------------------
  check("no evidence is no streak", streakFrom([], today) === 0);
  check(
    "three days ending today is a streak of three",
    streakFrom([today, y, d2], today) === 3,
    String(streakFrom([today, y, d2], today))
  );
  check(
    "it counts today OR yesterday as the end, so a habit kept last night is not broken",
    streakFrom([y, d2, d4 === d2 ? y : d2], today) === 2,
    String(streakFrom([y, d2], today))
  );
  check(
    "two silent days break it",
    streakFrom([shiftDay(today, -2), shiftDay(today, -3)], today) === 0
  );
  check(
    "a gap counts only the tail",
    streakFrom([today, y, d4], today) === 2,
    String(streakFrom([today, y, d4], today))
  );
  check("daysInWindow(7) ignores older days", daysInWindow([today, y, shiftDay(today, -30)], 7, today) === 2);

  // --- 2. live: una habit goal and a ledger --------------------------------
  const habit = await createGoal({
    title: `${marker} sport`,
    kind: "habit",
    habit_sources: ["task", "journal", "reflection", "checklist"],
    habit_checklist: "move",
  });
  const tree = await createGoal({ title: `${marker} tree` });

  check("a habit goal keeps its kind and its sources", habit.kind === "habit" && habit.habit_sources.includes("task"));

  const idA = `${marker}-task-a`;
  const first = await recordEvidence({ goalId: habit.id, source: "task", sourceRef: idA, day: today });
  check("recording evidence works", first === true);

  const replay = await recordEvidence({ goalId: habit.id, source: "task", sourceRef: idA, day: today });
  check("recording the SAME event again is a no-op, not a second day", replay === false);

  await recordEvidence({ goalId: habit.id, source: "journal", sourceRef: `${marker}-entry`, day: today });
  let summary = await getHabitSummary(habit.id, today);
  check(
    "two sources on one day count as ONE day (the union)",
    summary.total === 1 && summary.bySource.task === 1 && summary.bySource.journal === 1,
    `${summary.total} day(s), sources ${JSON.stringify(summary.bySource)}`
  );
  check("and the streak is 1, not 2", summary.streak === 1);

  await recordEvidence({ goalId: habit.id, source: "task", sourceRef: `${marker}-task-b`, day: y });
  summary = await getHabitSummary(habit.id, today);
  check("a day with evidence yesterday extends the streak", summary.streak === 2, String(summary.streak));

  // --- 3. progress is DERIVED ---------------------------------------------
  const stored = (await getGoals("active")).find((g) => g.id === habit.id);
  check(
    "the stored progress equals the number of days, not the number of events",
    stored?.progress === 2,
    `progress=${stored?.progress}`
  );

  // --- 4. a mis-tick takes the evidence back ------------------------------
  const removed = await removeEvidence({ goalId: habit.id, source: "task", sourceRef: `${marker}-task-b` });
  summary = await getHabitSummary(habit.id, today);
  check(
    "removing the evidence for a day removes the day from the streak",
    removed === true && summary.streak === 1 && summary.total === 1,
    `removed=${removed} streak=${summary.streak} days=${summary.total}`
  );

  // --- 5. the checklist source, recorded by the reflection writer ----------
  // A synthetic past day, deleted at the end: upsertReflection is keyed by day, and clobbering
  // a real reflection to test the ledger would be a fine way to lose his evening.
  //
  // TWO habits, because the previous version of this check failed for a good reason: `habit`
  // also declares `reflection` as a source, so its day legitimately survives on the reflection
  // even after the box is un-ticked. The scoping property is only testable on a habit whose
  // ONLY proof is the box.
  const testDay = "2020-01-05";
  const moveOnly = await createGoal({
    title: `${marker} move only`,
    kind: "habit",
    habit_sources: ["checklist"],
    habit_checklist: "move",
  });

  await upsertReflection({
    day: testDay,
    completed: true,
    checklist: [{ id: "move", label: "Moved my body", done: true }],
  });
  const habitDays = await getHabitDays(habit.id);
  const moveDays = await getHabitDays(moveOnly.id);
  check(
    "a ticked checklist item becomes evidence for every habit that names it",
    habitDays.includes(testDay) && moveDays.includes(testDay),
    `habit=${habitDays.join(",")} moveOnly=${moveDays.join(",")}`
  );

  await upsertReflection({
    day: testDay,
    completed: true,
    checklist: [{ id: "move", label: "Moved my body", done: false }],
  });
  const afterUntick = await getHabitDays(moveOnly.id);
  check(
    "un-ticking it takes the day back for the habit whose ONLY proof is that box",
    !afterUntick.includes(testDay),
    afterUntick.join(", ")
  );

  // …while a habit that also counts the reflection keeps the day, because the reflection was
  // still completed. Two sources, one day — and dropping one does not drop the other.
  const stillThere = await getHabitDays(habit.id);
  const { data: checklistRows } = await db
    .from("goal_evidence")
    .select("id")
    .eq("goal_id", habit.id)
    .eq("source", "checklist")
    .eq("day", testDay);
  check(
    "for the habit that counts both sources the day remains, but the checklist evidence is gone",
    stillThere.includes(testDay) && (checklistRows ?? []).length === 0,
    `days=[${stillThere.join(",")}] checklistRows=${(checklistRows ?? []).length}`
  );

  // --- 6. it stays scoped to the goal -------------------------------------
  const treeSummary = await getHabitSummary(tree.id, today);
  check("an unrelated goal has no evidence", treeSummary.total === 0, String(treeSummary.total));

  // --- 8. a manual day is evidence -----------------------------------------
  //
  // This runs BEFORE the cleanup below, because it needs the goal to still exist. It is the source
  // the new log_streak_day tool writes, and it is a source the DATABASE has to accept — the same
  // check constraint that silently rejected 'checklist' until migration 0034. The tool-contract
  // checks (a schema AND a handler for each new tool) live in section 7, where the source is read.
  const manualDay = "2026-01-02";
  const manualOk = await recordEvidence({
    goalId: habit.id,
    source: "manual",
    sourceRef: `${marker}-manual`,
    day: manualDay,
  });
  const manualSummary = await getHabitSummary(habit.id, manualDay);
  check(
    "a MANUAL day is accepted and counts as evidence",
    manualOk && manualSummary.total >= 1,
    `recordEvidence=${manualOk} total=${manualSummary.total}`
  );
  const manualAgain = await recordEvidence({
    goalId: habit.id,
    source: "manual",
    sourceRef: `${marker}-manual`,
    day: manualDay,
  });
  check("logging the same manual day twice is a no-op, not a second day", manualAgain === false);

  // --- 9. amounts and a daily target ---------------------------------------
  //
  // His gap list, 2026-09-22: "Streak kennt nur ja/nein, kein Zähler (eine Seite vs. 20 Seiten)".
  // An event now carries an amount, and a goal may carry the daily amount that MAKES a day — the
  // difference between "I opened the book" and "I read a page".
  const amountDay = "2026-01-05";
  check(
    "with no target, any amount counts the day",
    countingDays([{ day: amountDay, amount: 1 }], null).includes(amountDay)
  );
  check(
    "below the target, the day does not count yet",
    countingDays([{ day: amountDay, amount: 1 }], 3).length === 0
  );
  check(
    "two events on one day add up, and then the day counts",
    countingDays(
      [
        { day: amountDay, amount: 1 },
        { day: amountDay, amount: 2 },
      ],
      3
    ).includes(amountDay)
  );

  // Through the real writer. The first assertion here is a RULE, not an accident, and the first run
  // of this test failed precisely because I had assumed the opposite: setting a target RE-COUNTS the
  // days already on record. A day of one page is not a day for a three-page target, even if it
  // counted a moment earlier. That is what a target means.
  const totalBeforeAmount = (await getHabitSummary(habit.id, amountDay)).total;
  await updateGoal(habit.id, { habit_target: 3 });
  const baseline = (await getHabitSummary(habit.id, amountDay)).total;
  check(
    "setting a target re-counts the days already on record",
    baseline < totalBeforeAmount,
    `${totalBeforeAmount} -> ${baseline} counting day(s)`
  );

  const firstAmount = await recordEvidence({
    goalId: habit.id,
    source: "manual",
    sourceRef: `${marker}-amount`,
    day: amountDay,
    amount: 1,
  });
  const afterFirstAmount = (await getHabitSummary(habit.id, amountDay)).total;
  const secondAmount = await recordEvidence({
    goalId: habit.id,
    source: "manual",
    sourceRef: `${marker}-amount`,
    day: amountDay,
    amount: 3,
  });
  const afterSecondAmount = (await getHabitSummary(habit.id, amountDay)).total;
  check(
    "a below-target amount is recorded but does not add a day",
    firstAmount === true && afterFirstAmount === baseline,
    `new=${firstAmount} total ${baseline} -> ${afterFirstAmount}`
  );
  check(
    "saying a bigger amount corrects the event, and then the day counts",
    secondAmount === false && afterSecondAmount === baseline + 1,
    `new=${secondAmount} total ${baseline} -> ${afterSecondAmount}`
  );
  const afterSecondSummary = await getHabitSummary(habit.id, amountDay);
  check(
    "an amount is reported when it says more than a count would",
    afterSecondSummary.lastAmount === 3,
    `lastAmount=${afterSecondSummary.lastAmount}`
  );

  await updateGoal(habit.id, { habit_target: null });
  check(
    "clearing the target returns the goal to any-amount-counts",
    (await getGoals()).find((g) => g.id === habit.id)?.habit_target === null
  );

  // And the mirror image, found live on 2026-09-24: three binary events on one day (a task and two
  // confirmations) must NOT be reported as an amount, or "last: 3" reads as three pages.
  const binaryDay = "2026-01-06";
  await recordEvidence({
    goalId: habit.id,
    source: "task",
    sourceRef: `${marker}-binary-a`,
    day: binaryDay,
  });
  await recordEvidence({
    goalId: habit.id,
    source: "task",
    sourceRef: `${marker}-binary-b`,
    day: binaryDay,
  });
  const binarySummary = await getHabitSummary(habit.id, binaryDay);
  check(
    "binary confirmations on a day do not read as an amount",
    binarySummary.lastAmount === 0 && binarySummary.total > 0,
    `total=${binarySummary.total} lastAmount=${binarySummary.lastAmount}`
  );

  // THE RULE INVERTED ON 2026-11-20 (his spec: "Streaks dürfen NICHT als Tasks im Tagesplan auftauchen … Sie
  // laufen stattdessen als Flammen im Today-Tab … Der Tagesplan soll nur echte, konkrete Aufgaben enthalten").
  //
  // Until then this block asserted that planning CREATED one todo per streak. Now it asserts the opposite, and
  // both halves matter: the leftover row must GO, and nothing may take its place.
  const planTestDay = "2026-01-03";
  await db.from("items").insert({
    type: "todo",
    title: habit.title,
    status: "active",
    priority: 3,
    planned_for: planTestDay,
    goal_id: habit.id,
  });
  const cleared = await clearStreakTodos(planTestDay);
  check(
    "planning a day ARCHIVES the streak row that is lying there instead of writing one",
    cleared.removed >= 1,
    `removed=${cleared.removed}`
  );
  const { data: madeRows } = await db
    .from("items")
    .select("title,status,goal_id,planned_for")
    .eq("planned_for", planTestDay);
  const rows = (madeRows ?? []) as { title: string; status: string; goal_id: string | null }[];
  check(
    "…and no ACTIVE streak row is left on the day",
    rows.every((r) => r.status !== "active"),
    `${rows.length} row(s), ${rows.filter((r) => r.status === "active").length} still active`
  );
  // A second run has nothing left to do — and must not resurrect anything.
  const secondRun = await clearStreakTodos(planTestDay);
  check("…a second run finds nothing to clear (no resurrection)", secondRun.removed === 0, `removed=${secondRun.removed}`);

  await db.from("items").delete().eq("planned_for", planTestDay);
  const { count: leftOver } = await db
    .from("items")
    .select("id", { count: "exact", head: true })
    .eq("planned_for", planTestDay);
  check("cleanup removed the test day's todos", (leftOver ?? 0) === 0, `${leftOver ?? "?"} left`);

  // --- 10. one day, one unit ----------------------------------------------
  //
  // HIS REPORT, 2026-11-28: "sometimes i increase a streak. then i talk to nova about having done this and then
  // nova increases the streak once more. we need to have nova see that i already increased the streak for
  // today." Two doors wrote two identities for one day — the flame's tap used the DAY as its ref, log_streak_day
  // used a note — so the database's once-per-day rule never fired. The tool now writes the same ref AND says so.
  await recordEvidence({ goalId: habit.id, source: "task", sourceRef: `${marker}-dup`, day: testDay });
  const dupBefore =
    (await db.from("goal_evidence").select("id").eq("goal_id", habit.id).eq("day", testDay)).data ?? [];
  const { executeTool } = await import("../src/lib/claude-tools");
  const logged = JSON.parse(
    await executeTool("log_streak_day", { goal: habit.title, day: testDay })
  ) as { success?: boolean; alreadyRecorded?: boolean };
  const dupAfter =
    (await db.from("goal_evidence").select("id").eq("goal_id", habit.id).eq("day", testDay)).data ?? [];
  check(
    "logging a day that ALREADY has evidence reports it instead of adding a second unit",
    logged.alreadyRecorded === true && dupAfter.length === dupBefore.length,
    `alreadyRecorded=${logged.alreadyRecorded}, ${dupBefore.length} → ${dupAfter.length} row(s)`
  );

  // --- cleanup -------------------------------------------------------------
  await db.from("daily_reflections").delete().eq("day", testDay);
  await deleteGoal(habit.id);
  await deleteGoal(tree.id);
  await deleteGoal(moveOnly.id);
  const { count: orphans } = await db
    .from("goal_evidence")
    .select("id", { count: "exact", head: true })
    .eq("goal_id", habit.id);
  check("cleanup removed the test goal and its evidence (cascade)", (orphans ?? 0) === 0);

  // --- 7. and the conversion is EXPRESSIBLE --------------------------------
  //
  // This is the bug the user hit on 2026-09-22: he asked for his reading goal to become a streak,
  // and Nova answered "Umgestellt: …" while the database was untouched. `kind`, `habit_sources` and
  // `habit_checklist` existed in the goals table, in GOAL_COLS and in UpdateGoalInput — but NOT in
  // the update_goal tool SCHEMA, so the model could not express the change. Nothing in the system
  // noticed, because a tool that is never called successfully is indistinguishable from a tool that
  // worked. A field the data layer can write and the tool contract cannot express is a silent hole,
  // so it is asserted here instead of trusted.
  const toolsSrc = readFileSync(new URL("../src/lib/claude-tools.ts", import.meta.url), "utf8");
  const schemaStart = toolsSrc.indexOf('name: "update_goal"');
  const updateSchema = schemaStart === -1 ? "" : toolsSrc.slice(schemaStart, schemaStart + 2400);
  check("the update_goal tool exists", schemaStart !== -1);
  check(
    "update_goal can express a habit conversion (kind)",
    /kind: \{/.test(updateSchema) && /enum: \["tree", "habit", "both"\]/.test(updateSchema),
    "kind is missing from the tool schema — a conversion is impossible to ask for"
  );
  check(
    "update_goal can express where a habit's evidence comes from (habit_sources)",
    /habit_sources: \{/.test(updateSchema) && /"reflection"/.test(updateSchema),
    "habit_sources is missing from the tool schema"
  );
  check(
    "update_goal refuses unknown fields rather than reporting success",
    /WRITABLE/.test(toolsSrc) && /error: `update_goal cannot change/.test(toolsSrc),
    "an unsupported field would be silently ignored and the turn would claim success"
  );
  check(
    "update_goal verifies the write and reports success:false when a value did not stick",
    /const mismatched = Object\.entries\(rest\)/.test(toolsSrc) &&
      /success: mismatched\.length === 0/.test(toolsSrc)
  );

  // The capabilities added on 2026-09-22, when the user asked for "more power". A capability
  // disappears SILENTLY in exactly one place — the tool contract: a description with no handler
  // throws on the turn, a handler with no description is invisible to the model, and a FIELD the
  // library supports but the schema omits is the update_goal bug that started all of this.
  for (const name of ["update_milestone", "delete_milestone", "log_streak_day", "get_overview"]) {
    check(
      `tool "${name}" has a schema AND a handler`,
      toolsSrc.includes(`name: "${name}"`) && toolsSrc.includes(`case "${name}": {`)
    );
  }
  // AND THE ONE THAT IS GONE STAYS GONE (2026-11-20): a tool that writes streak rows into the plan must not
  // come back without this failing — that is how it would sneak back in.
  check(
    'tool "ensure_streak_todos" no longer exists (streaks are flames, not plan rows)',
    !toolsSrc.includes('name: "ensure_streak_todos"') && !toolsSrc.includes('case "ensure_streak_todos"'),
    "a streak-writing tool is back in the contract"
  );
  check(
    "plan_day tells the model to keep streaks out of the plan",
    /STRICTLY NO HABITS OR STREAKS AS BLOCKS/.test(toolsSrc),
    "the plan_day description lost the rule"
  );
  check(
    "update_item can RESCHEDULE and link a goal (fields the library always had)",
    toolsSrc.includes("planned_for: {") && toolsSrc.includes("goal_id: {"),
    "planned_for/goal_id are missing from the update_item schema"
  );

  // --- 8. ONE GOAL WITH BOTH A TREE AND A STREAK (his "Punkt 2") ------------
  //
  // The third kind 'both': the MILESTONE tree owns `progress`, and a STREAK is counted beside it from
  // the ledger. The one thing that must never happen is the two numbers writing over each other in the
  // single `progress` column — so every check below is really about which reader owns that column.
  const both = await createGoal({ title: `${marker} both`, kind: "both" });
  await createMilestone({ goal_id: both.id, title: `${marker} step 1` });
  await createMilestone({ goal_id: both.id, title: `${marker} step 2` });
  const afterMs = (await getGoals("active")).find((g) => g.id === both.id);
  check(
    "8a. a 'both' goal's progress comes from its MILESTONES (the tree owns the number)",
    afterMs?.progress === 0 && afterMs?.target === 2,
    `progress=${afterMs?.progress}, target=${afterMs?.target}`
  );

  await recordEvidence({ goalId: both.id, source: "manual", sourceRef: `${marker}-e1`, day: today });
  await recordEvidence({ goalId: both.id, source: "manual", sourceRef: `${marker}-e2`, day: y });
  const afterEvidence = (await getGoals("active")).find((g) => g.id === both.id);
  const bothSummary = await getHabitSummary(both.id);
  check(
    "8b. the streak is counted BESIDE the tree, never written into `progress`",
    bothSummary.streak === 2 && afterEvidence?.progress === 0,
    `streak=${bothSummary.streak}, progress=${afterEvidence?.progress} (must stay 0)`
  );

  const firstStep = (await getMilestones(both.id))[0];
  await toggleMilestone(firstStep.id, true);
  const afterTick = (await getGoals("active")).find((g) => g.id === both.id);
  const streakAfterTick = (await getHabitSummary(both.id)).streak;
  check(
    "8c. ticking a milestone moves the tree number, and the streak is untouched",
    afterTick?.progress === 1 && streakAfterTick === 2,
    `progress=${afterTick?.progress}, streak=${streakAfterTick}`
  );

  // The journal bump must be a no-op for 'both' too — the number belongs to the tree.
  await incrementGoalProgress(both.id);
  const afterBump = (await getGoals("active")).find((g) => g.id === both.id);
  check(
    "8d. a journal mention does not bump a 'both' goal (the tree owns the number)",
    afterBump?.progress === 1,
    `progress=${afterBump?.progress} (must still be 1)`
  );

  await deleteGoal(both.id);

  // --- 9. WEEKLY STREAKS (his "mindestens einmal die Woche", 2026-10-07) ----
  //
  // A streak that only counts DAYS cannot say "at least once a week": the goal kept counting days per
  // week. The period makes the WEEK the unit, so a goal kept on Monday one week and Thursday the next is
  // a 2-week streak however far apart those days are — and a weekly target of 2 means two in ONE week.
  const mon = shiftDay(today, -((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7));
  const weekKeys = (rows: { day: string; amount?: number }[], target: number | null) =>
    countingKeys(rows, "week", target);
  check(
    "9a. a week index is the same all week and steps by one per week",
    weekIndex(mon) === weekIndex(shiftDay(mon, 6)) && weekIndex(mon) + 1 === weekIndex(shiftDay(mon, 7)),
    `${weekIndex(mon)} → ${weekIndex(shiftDay(mon, 7))}`
  );
  check(
    "9b. one day in a week makes that WEEK count",
    weekKeys([{ day: mon }], 1).length === 1 &&
      streakFromKeys(weekKeys([{ day: mon }], 1), "week", mon) === 1
  );
  check(
    "9c. two consecutive weeks is a 2-WEEK streak, however far apart the days",
    streakFromKeys(
      weekKeys([{ day: mon }, { day: shiftDay(mon, 9) }], 1),
      "week",
      shiftDay(mon, 9)
    ) === 2
  );
  check(
    "9d. a skipped week breaks the weekly streak",
    streakFromKeys(weekKeys([{ day: mon }], 1), "week", shiftDay(mon, 14)) === 0
  );
  check(
    "9e. a weekly target of 2 needs two units in the SAME week",
    weekKeys([{ day: mon, amount: 1 }, { day: shiftDay(mon, 2), amount: 1 }], 2).length === 1 &&
      weekKeys([{ day: mon, amount: 2 }], 2).length === 1 &&
      weekKeys([{ day: mon, amount: 1 }], 2).length === 0
  );

  // --- 10. REST DAYS: A DAILY HABIT WITH A FREE WEEKEND (his report, 2026-12-06) -------------------
  //
  // His words, about "Handy in Jacke": "das ist gerade bei 3 von 5 und ich glaube, es wird erst als Wochenstreak
  // gezählt, wenn ich alle 5 von 5 mache, aber eigentlich ist es eine Tagesstreak, die einfach am Samstag und Sonntag
  // pausiert oder nicht? Also eigentlich brauchen wir eine andere Mechanik." So: the streak skips rest days, a rest
  // day is never a miss, and the week's denominator becomes the number of ACTIVE days ("3 von 5").
  const sunday = "2026-12-06"; // a Sunday, the day he reported it
  const friday = "2026-12-04";
  const thursday = "2026-12-03";
  const wednesday = "2026-12-02";
  check(
    "10a. Sunday is a rest day for a Mon–Fri habit, and the last active day is Friday",
    isRestDay(sunday, [0, 6]) && !isRestDay(friday, [0, 6]) && latestActiveDay(sunday, [0, 6]) === friday,
    `latestActiveDay(${sunday}) = ${latestActiveDay(sunday, [0, 6])}`
  );
  check(
    "10b. the week has FIVE active days, not seven — that is the honest denominator",
    activeDaysInWeek(sunday, [0, 6]) === 5 && activeDaysInWeek(sunday, []) === 7,
    `${activeDaysInWeek(sunday, [0, 6])} active / ${activeDaysInWeek(sunday, [])} with no rest days`
  );
  check(
    "10c. a daily streak walks THROUGH the weekend: Thu + Fri is a 2-day streak on Sunday",
    streakFromKeys([thursday, friday], "day", sunday, [0, 6]) === 2 &&
      // …while without rest days the same two days are already broken on Sunday
      streakFromKeys([thursday, friday], "day", sunday, []) === 0,
    "rest days skipped, no phantom miss"
  );
  check(
    "10d. one gap is still bridged inside the active days (Wed missing, Thu+Fri kept)",
    streakFromKeys([wednesday, friday], "day", sunday, [0, 6]) === 2,
    "the freeze rule survives the rest-day walk"
  );

  const resting = await createGoal({
    title: `${marker} restdays`,
    kind: "habit",
    habit_period: "day",
    habit_rest_days: [0, 6],
  });
  for (const day of [wednesday, thursday, friday]) {
    await recordEvidence({ goalId: resting.id, source: "manual", sourceRef: `${marker}-${day}`, day });
  }
  const restSummary = await getHabitSummary(resting.id, sunday);
  check(
    "10e. a STORED rest-day habit: streak alive on Sunday, 3 of 5 weekdays done, today is 'frei'",
    restSummary.streak === 3 &&
      restSummary.weekDone === 3 &&
      restSummary.weekActiveDays === 5 &&
      restSummary.restToday === true,
    `streak=${restSummary.streak} week=${restSummary.weekDone}/${restSummary.weekActiveDays} restToday=${restSummary.restToday}`
  );
  check(
    "10f. and the line she reads says both things: 'diese Woche 3/5' and the free days",
    /diese Woche 3\/5/.test(habitLine(restSummary)) && /frei So\+Sa/.test(habitLine(restSummary)),
    habitLine(restSummary)
  );
  check(
    "10g. keptInPeriod is TRUE on a rest day (a weekend cannot make a weekday habit look missed)",
    keptInPeriod(restSummary, sunday) === true,
    "Sunday is not a miss"
  );
  await deleteGoal(resting.id);

  const weekly = await createGoal({
    title: `${marker} weekly`,
    kind: "habit",
    habit_period: "week",
    habit_target: 1,
  });
  await recordEvidence({
    goalId: weekly.id,
    source: "manual",
    sourceRef: `${marker}-w1`,
    day: shiftDay(mon, -7),
  });
  await recordEvidence({ goalId: weekly.id, source: "manual", sourceRef: `${marker}-w2`, day: mon });
  const weeklySummary = await getHabitSummary(weekly.id);
  check(
    "9f. a STORED weekly habit counts weeks, not days",
    weeklySummary.period === "week" && weeklySummary.streak === 2,
    `period=${weeklySummary.period}, streak=${weeklySummary.streak}`
  );
  await deleteGoal(weekly.id);

  console.log(`\n${checks - failures}/${checks} checks passed`);
  if (failures > 0) process.exitCode = 1;
}

main().catch(async (err) => {
  console.error(err);
  await db.from("goals").delete().like("title", `${marker}%`);
  process.exitCode = 1;
});
