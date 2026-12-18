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
  clearStreakTodos,
  localDay,
  sweepStaleHabitTodos,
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

  // --- 5. a leftover streak row is TAKEN OFF the day ------------------------
  //
  // Until 2026-11-20 this section pinned the RENAME ("a streak's todo follows the streak's CURRENT
  // name"). His spec of 2026-11-20 removed the todo itself — "Streaks dürfen NICHT als Tasks im
  // Tagesplan auftauchen" — so the row that months of the old behaviour left on the day is archived,
  // and nothing takes its place. Renaming it would be polishing something that should not be there.
  const goalTitle = `${marker} habit`;
  const goal = await createGoal({ title: `${goalTitle} NEW`, kind: "habit" });
  goals.push(goal.id);
  const stale = await createItem({
    type: "todo",
    title: `${goalTitle} OLD`,
    planned_for: today,
    goal_id: goal.id,
  });
  created.push(stale.id);
  const cleared = await clearStreakTodos(today);
  const staleAfter = (
    await db.from("items").select("status").eq("id", stale.id).maybeSingle()
  ).data as { status?: string } | null;
  const replacement = await todosFor(today, goal.id);
  check(
    "5a. a leftover streak row is ARCHIVED — taken off the day, not renamed",
    staleAfter?.status === "archived" && cleared.removed >= 1 && cleared.titles.length >= 1,
    `status ${staleAfter?.status ?? "?"}, cleared ${cleared.removed}`
  );
  check(
    "5b. and nothing is written in its place",
    replacement.filter((r) => r.status !== "archived").length === 0,
    `${replacement.length} row(s) for that goal, ${replacement.filter((r) => r.status === "active").length} active`
  );

  // --- 6. a streak never gets a plan row, however often the sweep runs ------
  //
  // The old complaint was the opposite one ("Ich hab 'Regelmäßig Sport machen' von heute gedroppt,
  // und eine Sekunde später hat das System es neu angelegt"). That cannot happen now because nothing
  // is written here at all — pinned by sweeping a streak that has no row, twice.
  const dropGoal = await createGoal({ title: `${marker} drop streak`, kind: "habit" });
  goals.push(dropGoal.id);
  await clearStreakTodos(today);
  const afterFirst = await todosFor(today, dropGoal.id);
  await clearStreakTodos(today);
  const afterSecond = await todosFor(today, dropGoal.id);
  check(
    "6. a streak gets no plan row — not on the first sweep, not on the second",
    afterFirst.length === 0 && afterSecond.length === 0,
    `${afterFirst.length} then ${afterSecond.length} row(s)`
  );

  // --- 7. the cadence does not matter --------------------------------------
  //
  // On 2026-09-27 he explicitly chose that a weekly streak still gets its daily todo. That choice is
  // void since 2026-11-20: the PERIOD now decides when the flame is due, not whether a row exists.
  // Both cadences are pinned so the old decision cannot come back silently.
  const weeklyGoal = await createGoal({
    title: `${marker} weekly streak`,
    kind: "habit",
    cadence: "weekly",
  });
  goals.push(weeklyGoal.id);
  const monthlyGoal = await createGoal({ title: `${marker} monthly streak`, kind: "habit" });
  goals.push(monthlyGoal.id);
  await db.from("goals").update({ habit_period: "month" }).eq("id", monthlyGoal.id);
  await clearStreakTodos(today);
  const weeklyTodos = await todosFor(today, weeklyGoal.id);
  const monthlyTodos = await todosFor(today, monthlyGoal.id);
  check(
    "7. a WEEKLY and a MONTHLY streak get no plan row either",
    weeklyTodos.length === 0 && monthlyTodos.length === 0,
    `weekly ${weeklyTodos.length}, monthly ${monthlyTodos.length} row(s)`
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

  // A MADE-UP ID IS REFUSED BEFORE THE DATABASE (2026-12-18, the Luna replay sent update_item {id:"a7f9"}).
  // The guard has existed since 2026-10-01 — a non-UUID `id` is tried as a TITLE first, then refused with the
  // way out — but nothing pinned it, so the replay read like an unguarded write.
  const madeUp = await executeTool("update_item", { id: "a7f9", status: "done" });
  check(
    "10b. a made-up id is refused before the database, and the message says where ids come from",
    /"success":false/.test(madeUp) && /only come from a/.test(madeUp) && /search_items/.test(madeUp),
    madeUp.slice(0, 110)
  );
  const byTitle = await executeTool("update_item", { id: correction, planned_time: "19:00" });
  const afterTitle = await timeOf();
  check(
    "10c. …while a TITLE in the id field resolves when exactly one row carries it",
    /"success":true/.test(byTitle) && afterTitle === "19:00",
    `time ${afterTitle ?? "(none)"} — ${byTitle.slice(0, 60)}`
  );

  // --- 11. a plan block that names a STREAK ---------------------------------
  //
  // Until 2026-11-20 writePlan honoured such blocks and the matching existed to stop them doubling
  // ("todos were created in 2 ways like Morgensport and sth else"). His spec: "Der Tagesplan soll nur
  // echte, konkrete Aufgaben enthalten … keine Streak-Habits."
  //
  // REFINED 2026-12-04, because that spec was being applied to the wrong thing. He said "ich muss noch 2 mal ins gym
  // die woche" — and the plan for the next three days held NO gym, because every block naming the streak was thrown
  // away. What he forbade is a streak appearing as a TASK: an untimed "Muskeln aufbauen" row on a day. A block WITH a
  // time is an appointment he reserved, and it is written — without the goal link, so the next plan's streak sweep
  // cannot erase it. Both halves are pinned here.
  const shortGoal = await createGoal({ title: `${marker} short phrase streak`, kind: "habit" });
  goals.push(shortGoal.id);
  const planned = await writePlan(today, [
    { title: `${marker} short`, goal: `${marker} short phrase streak`, time: "07:30" },
  ]);
  // By TITLE, not by goal: the whole point is that the row is NOT linked to the streak.
  const timedRows = (await rowsNamed(`${marker} short`)).filter((r) => r.status === "active" || r.status === "done");
  check(
    "11a. a TIMED block naming a streak IS written — as a task, not linked to the streak",
    timedRows.length === 1,
    `${timedRows.length} row(s) with that title`
  );

  // …and the untimed one is still refused: that is the row nobody can tick in a day.
  const untimed = await writePlan(today, [{ title: `${marker} short`, goal: `${marker} short phrase streak` }]);
  const afterUntimed = (await rowsNamed(`${marker} short`)).filter(
    (r) => r.status === "active" || r.status === "done"
  );
  // Dropped, NOT failed (2026-11-28): refusing a streak block is the rule working, so it must not make the whole
  // plan report success:false — that sent the model into a retry round for a plan that had already been written.
  const wasDropped = untimed.droppedStreaks.some((d) => /streak/i.test(d.reason));
  check(
    "11b. an UNTIMED streak block writes no row of its own and is DROPPED (not counted as a failure)",
    afterUntimed.length === 1 && wasDropped && untimed.failures.length === 0,
    `${afterUntimed.length} row(s) linked, dropped: ${untimed.droppedStreaks.map((d) => d.title).join(", ") || "none"}, failures: ${untimed.failures.length}`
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
