// The same task does not get born again every morning.
//
// Run: npm run day:dedupe:test
//   (= node --env-file=.env.local --import tsx scripts/day-dedupe-test.ts)
//
// THE COMPLAINT, and it came on three separate days:
//   23.09. "Jetzt hast du mehr lesen und eine Seite secure lesen. Bitte gib dann mehrlesen weg."
//          "Ich sehe in meinem Today-Tab immer noch 'Mehr lesen'."
//   24.09. "Du hast aber morgen Sport doppelt angelegt. Überprüf bitte deine Arbeit."
//   26.09. six open "Hausarzt anrufen" rows, one added every morning, and the cleanup had to be
//          asked for by hand ("Ja, bitte räum da auf, danke").
//
// addDayTask only ever looked at TODAY, so a task he did not do was written fresh every day under
// the same title. Now an open task of the same name from an earlier day is MOVED onto today — the
// same row, with its id, its goal link and its note intact.
//
// It creates marker rows and removes them again; nothing of his is touched.

import { createServiceClient } from "../src/lib/supabase";
import { createItem, deleteItem, updateItem } from "../src/lib/db";
import {
  addOrMoveDayTask,
  ensureHabitTodos,
  localDay,
  sweepStaleHabitTodos,
  updateDayTask,
  writePlan,
} from "../src/lib/day";
import { createGoal, deleteGoal } from "../src/lib/goals";

const db = createServiceClient();
const marker = `daydedupe-${Date.now()}`;
const created: string[] = [];
const goals: string[] = [];

let passed = 0;
let failed = 0;

function check(name: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (ok) passed++;
  else failed++;
}

/** A plain calendar shift on a YYYY-MM-DD name (no zone maths: the name is already local). */
function shift(day: string, delta: number): string {
  const [y, m, d] = day.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + delta);
  return dt.toISOString().slice(0, 10);
}

/** Every todo on a day that belongs to one goal. */
async function todosFor(day: string, goalId: string): Promise<{ id: string; status: string }[]> {
  const { data, error } = await db
    .from("items")
    .select("id,status")
    .eq("type", "todo")
    .eq("planned_for", day)
    .eq("goal_id", goalId);
  if (error) throw new Error(error.message);
  return (data ?? []) as { id: string; status: string }[];
}

async function rowsNamed(title: string): Promise<{ id: string; status: string }[]> {
  const { data, error } = await db
    .from("items")
    .select("id,status")
    .eq("type", "todo")
    .eq("title", title);
  if (error) throw new Error(error.message);
  return (data ?? []) as { id: string; status: string }[];
}

async function main(): Promise<void> {
  console.log("Day tasks: move, never duplicate.");
  const today = localDay();
  const yesterday = shift(today, -1);

  // --- 1. an OPEN task from yesterday is MOVED, not duplicated ---------------
  const t1 = `${marker} carried`;
  const first = await createItem({ type: "todo", title: t1, planned_for: yesterday });
  created.push(first.id);
  const moved = await addOrMoveDayTask({ title: t1, planned_for: today });
  const rows1 = await rowsNamed(t1);
  check(
    "1a. the task from yesterday was MOVED onto today (same row)",
    moved.moved === true && moved.item.id === first.id && moved.item.planned_for === today,
    `moved=${moved.moved}, same id=${moved.item.id === first.id}, day=${moved.item.planned_for}`
  );
  check(
    "1b. and there is still exactly ONE row with that title",
    rows1.length === 1,
    `${rows1.length} row(s) — this is the duplicate the user reported three days running`
  );

  // --- 2. an UNDATED open task is moved the same way -------------------------
  const t2 = `${marker} undated`;
  const undated = await createItem({ type: "todo", title: t2 });
  created.push(undated.id);
  const movedUndated = await addOrMoveDayTask({ title: t2, planned_for: today });
  check(
    "2. an open task with no day is moved onto today, not copied",
    movedUndated.moved === true && movedUndated.item.id === undated.id,
    `moved=${movedUndated.moved}`
  );

  // --- 3. a DONE task does not get carried ----------------------------------
  const t3 = `${marker} done`;
  const done = await createItem({ type: "todo", title: t3, planned_for: yesterday });
  created.push(done.id);
  await updateItem(done.id, { status: "done" });
  const fresh = await addOrMoveDayTask({ title: t3, planned_for: today });
  created.push(fresh.item.id);
  check(
    "3. a task he actually FINISHED yesterday is a new task today",
    fresh.moved === false && fresh.item.id !== done.id,
    `moved=${fresh.moved} (a finished task is a fact, not an obligation to carry)`
  );

  // --- 4. an ARCHIVED (dropped) task is not silently resurrected -------------
  const t4 = `${marker} dropped`;
  const dropped = await createItem({ type: "todo", title: t4, planned_for: yesterday });
  created.push(dropped.id);
  await updateItem(dropped.id, { status: "archived" });
  const afterDrop = await addOrMoveDayTask({ title: t4, planned_for: today });
  created.push(afterDrop.item.id);
  check(
    "4. a DROPPED task is not resurrected by planning",
    afterDrop.moved === false && afterDrop.item.id !== dropped.id,
    `moved=${afterDrop.moved} (dropping it was a decision; undoing it silently would be worse)`
  );

  // --- 5. a streak's todo follows the streak's CURRENT name -----------------
  //
  // ensureHabitTodos is the production path and it runs for every active habit, so this call also
  // does what a morning plan does to his real streaks — which is intended: this is the same code.
  const goalTitle = `${marker} habit`;
  const goal = await createGoal({ title: `${goalTitle} NEW`, kind: "habit" });
  const stale = await createItem({
    type: "todo",
    title: `${goalTitle} OLD`,
    planned_for: today,
    goal_id: goal.id,
  });
  created.push(stale.id);
  await ensureHabitTodos(today);
  const { data: renamed } = await db
    .from("items")
    .select("id,title")
    .eq("id", stale.id)
    .maybeSingle();
  const title = (renamed as { title?: string } | null)?.title ?? "";
  const sameCount = (await rowsNamed(`${goalTitle} NEW`)).length;
  check(
    "5. a renamed streak renames its todo IN PLACE (no second row)",
    title === `${goalTitle} NEW` && sameCount === 1,
    `title now "${title}", rows with the new name: ${sameCount}`
  );

  // --- 6. a streak todo he DROPPED stays dropped for the day ----------------
  //
  // Reported live on 2026-09-27, while it was happening: "Ich hab 'Regelmäßig Sport machen' von
  // heute gedroppt, und eine Sekunde später hat das System es neu angelegt — solange das nicht
  // gefixt ist, kommt es morgen wieder." A sweep that undoes a removal makes the Today list
  // something he cannot edit: every drop would be provisional.
  const dropGoal = await createGoal({ title: `${marker} drop streak`, kind: "habit" });
  goals.push(dropGoal.id);
  await ensureHabitTodos(today);
  const before = await todosFor(today, dropGoal.id);
  check(
    "6a. the sweep created the streak's todo in the first place",
    before.length === 1,
    `${before.length} todo(s) for that goal`
  );
  if (before.length === 1) {
    await updateDayTask(before[0].id, { status: "archived" });
    await ensureHabitTodos(today);
    const after = await todosFor(today, dropGoal.id);
    const stillOpen = after.filter((r) => r.status !== "archived");
    check(
      "6b. after he drops it, the sweep does NOT create it again the same day",
      stillOpen.length === 0 && after.length === 1,
      `${after.length} row(s), ${stillOpen.length} open — the archived one must stay the only one`
    );
  }

  // --- 7. his cadence decision, pinned --------------------------------------
  //
  // On 2026-09-27 he chose to keep the current behaviour (a weekly streak does still get a daily
  // todo) and fix only the re-creation. That is a CHOICE, not an oversight, so it is asserted: a
  // future "fix" cannot quietly change what he decided without failing here first.
  const weeklyGoal = await createGoal({
    title: `${marker} weekly streak`,
    kind: "habit",
    cadence: "weekly",
  });
  goals.push(weeklyGoal.id);
  await ensureHabitTodos(today);
  const weeklyTodos = await todosFor(today, weeklyGoal.id);
  check(
    "7. a WEEKLY streak still gets its daily todo (his explicit choice — do not change it silently)",
    weeklyTodos.length === 1,
    `${weeklyTodos.length} todo(s) for the weekly streak`
  );

  // --- 8. a corrected time is APPLIED, not swallowed -------------------------
  //
  // The eval case `one-row-per-truth` ("leg mir X für heute 15:00 an" → "nein, doch 16:00") was red
  // because addDayTask returned the existing row UNTOUCHED — and preventing the duplicate without
  // applying the correction is not the same as getting it right; the second sentence is the one he
  // means. Pinned here cheaply, so the model-based eval is not the only thing guarding it.
  const correction = `${marker} correction`;
  const at15 = await addOrMoveDayTask({ title: correction, planned_for: today, planned_time: "15:00" });
  created.push(at15.item.id);
  const at16 = await addOrMoveDayTask({ title: correction, planned_for: today, planned_time: "16:00" });
  const correctionRows = await rowsNamed(correction);
  check(
    "8. a later time for the same task lands on the ONE row (no twin, no ignored correction)",
    at16.item.id === at15.item.id &&
      correctionRows.length === 1 &&
      at16.item.planned_time === "16:00",
    `${correctionRows.length} row(s), time ${at16.item.planned_time ?? "(none)"}`
  );

  // ... and the OTHER door the model uses for the same correction: update_item. All four routes were
  // measured on 2026-10-10 (add again at 16:00, update_item with planned_time at 17:00, and the `time`
  // ALIAS the day tools use at 18:00) — each one writes the one row. Pinned here so a regression costs a
  // cheap test rather than showing up as a flaky behaviour case, and so the alias cannot be "tidied away".
  const { executeTool } = await import("../src/lib/claude-tools");
  const timeOf = async (): Promise<string | null> => {
    const { data } = await db
      .from("items")
      .select("planned_time")
      .eq("id", at16.item.id)
      .maybeSingle();
    return (data as { planned_time: string | null } | null)?.planned_time ?? null;
  };

  await executeTool("update_item", { id: at16.item.id, planned_time: "17:00" });
  const afterUpdate = await timeOf();
  check(
    "9. update_item writes the time too (the same correction through the other tool)",
    afterUpdate === "17:00",
    `time ${afterUpdate ?? "(none)"}`
  );

  await executeTool("update_item", { id: at16.item.id, time: "18:00" });
  const afterAlias = await timeOf();
  check(
    "10. update_item accepts `time` as well — the name the day tools use for the same column",
    afterAlias === "18:00",
    `time ${afterAlias ?? "(none)"} (a refusal here is what left the eval case red for months)`
  );

  // --- 11. ONE ROW PER INTENTION, even when the words differ (2026-10-12) ----
  //
  // His words: "todos were created in 2 ways like Morgensport and sth else". The streak's row is named
  // after the GOAL ("Morgens Sport machen"); the plan block carries his shorter phrase for the same thing
  // ("Morgensport"). Same goal_id, two rows — and title matching can never see that.
  const shortGoal = await createGoal({ title: `${marker} short phrase streak`, kind: "habit" });
  goals.push(shortGoal.id);
  await ensureHabitTodos(today);
  const streakRow = (await todosFor(today, shortGoal.id))[0];
  check("11a. the streak's row exists, named after the goal", !!streakRow, streakRow ? "1 row" : "none");

  await writePlan(today, [
    { title: `${marker} short`, goal: `${marker} short phrase streak`, time: "07:30" },
  ]);
  const afterPlan = await todosFor(today, shortGoal.id);
  const timedRow = streakRow
    ? ((await db.from("items").select("planned_time").eq("id", streakRow.id).maybeSingle()).data as
        | { planned_time?: string }
        | null)
    : null;
  check(
    "11b. a block for the same GOAL does not add a second row — it puts the time on the existing one",
    afterPlan.length === 1 && timedRow?.planned_time === "07:30",
    `${afterPlan.length} row(s), time ${timedRow?.planned_time ?? "-"}`
  );

  // --- 12. streak rows from days that are OVER go to bed by themselves -------
  //
  // He had to ASK for this on 2026-10-12, and the answer was ELEVEN rows, the oldest from 29.09. The
  // promise that must not break: a NORMAL task he did not do is carried over — only habit work expires.
  const dayBefore = shift(today, -1);
  const staleHabitRow = await createItem({
    type: "todo",
    title: `${marker} stale streak`,
    planned_for: dayBefore,
    tags: ["dayplan", "habit"],
  });
  const stalePlainRow = await createItem({
    type: "todo",
    title: `${marker} stale plain`,
    planned_for: dayBefore,
  });
  created.push(staleHabitRow.id, stalePlainRow.id);
  await sweepStaleHabitTodos(today);
  const habitAfter = (await db.from("items").select("status").eq("id", staleHabitRow.id).maybeSingle())
    .data as { status?: string } | null;
  const plainAfter = (await db.from("items").select("status").eq("id", stalePlainRow.id).maybeSingle())
    .data as { status?: string } | null;
  check(
    "12. a streak row from an earlier day is archived; a plain task is left alone",
    habitAfter?.status === "archived" && plainAfter?.status === "active",
    `habit=${habitAfter?.status ?? "?"}, plain=${plainAfter?.status ?? "?"}`
  );

  // --- cleanup ---------------------------------------------------------------
  for (const id of created) await deleteItem(id).catch(() => undefined);
  // The sweep's own rows carry the marker in their title (they are named after the goal).
  await db.from("items").delete().like("title", `${marker}%`);
  for (const id of [...goals, goal.id]) await deleteGoal(id).catch(() => undefined);
  console.log(
    `\ncleanup: ${created.length} marker row(s) and ${goals.length + 1} temporary goal(s) removed`
  );

  console.log(
    `\n${passed} passed, ${failed} failed ` +
      `(${failed === 0 ? "ALL DAY-DEDUPE CHECKS PASSED" : "FAILURES ABOVE"})`
  );
  process.exit(failed === 0 ? 0 : 1);
}

main().catch(async (err) => {
  console.error("day-dedupe test crashed:", err);
  try {
    for (const id of created) await deleteItem(id).catch(() => undefined);
    await db.from("items").delete().like("title", `${marker}%`);
  } catch {
    // best effort
  }
  process.exit(1);
});
