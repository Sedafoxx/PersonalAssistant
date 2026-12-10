// WEEK TODOS: a todo that belongs to a week, and the two rules that keep the lists honest.
//
// His ask, 2026-11-22, verbatim: "in the today tab, i want weekly todos, so like if i say i wanna do sth this
// week, or when i say on sunday when i do the sunday reflection that i want to have my week planned, i want the
// todos to be collected there. so i guess after the streaks, another todo section for weekly stuff."
//
// The properties worth pinning, because each one is a way this feature breaks:
//   1. a week todo is ONE thing in ONE list — never also on today, never also in the backlog (planned_for null
//      makes both lists want it);
//   2. "→ today" moves the SAME row and clears the week, so the move cannot leave a twin behind;
//   3. his carry decision: an undone week todo walks into the new week ONCE, then falls into the backlog;
//   4. finished work is never carried — a tick is a record, not a debt.
//
// Run: node --env-file=.env.local --import tsx scripts/week-todos-test.ts

import { createServiceClient } from "../src/lib/supabase";
import { deleteItem } from "../src/lib/db";
import {
  addWeekTask,
  carryWeekTodos,
  getDay,
  localDay,
  moveWeekTaskToDay,
  weekStart,
} from "../src/lib/day";
import { mondayOf } from "../src/lib/week";

const db = createServiceClient();
const marker = `weektodo-${Date.now()}`;
const created: string[] = [];

let passed = 0;
let failed = 0;

function check(name: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (ok) passed++;
  else failed++;
}

/** A calendar day moved by whole days, computed here so the test needs no internal. */
function shift(day: string, days: number): string {
  const [y, m, d] = day.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

/** A row planted straight into the table, so `created_at` (the carry age) can be chosen. */
async function plant(title: string, plannedWeek: string | null, createdDaysAgo: number): Promise<string> {
  const { data, error } = await db
    .from("items")
    .insert({
      type: "todo",
      title,
      status: "active",
      planned_week: plannedWeek,
      created_at: new Date(Date.now() - createdDaysAgo * 864e5).toISOString(),
    })
    .select("id")
    .single();
  if (error) throw new Error(error.message);
  const id = (data as { id: string }).id;
  created.push(id);
  return id;
}

async function row(id: string): Promise<{ planned_for: string | null; planned_week: string | null; status: string } | null> {
  const { data } = await db
    .from("items")
    .select("planned_for,planned_week,status")
    .eq("id", id)
    .maybeSingle();
  return (data as { planned_for: string | null; planned_week: string | null; status: string } | null) ?? null;
}

async function main(): Promise<void> {
  console.log("Week todos: one list, one move, one carry.\n");
  const today = localDay();
  const monday = weekStart(today);
  const lastMonday = shift(monday, -7);

  // --- 1. the week key ------------------------------------------------------
  // Monday starts the week, and the value is a plain calendar day. lib/week.ts `mondayOf` is the grid's own
  // rule; two implementations of "which week is this" is a drift risk, so they are compared on all seven days.
  const week = [0, 1, 2, 3, 4, 5, 6].map((i) => shift(monday, i));
  const agree = week.every((d) => weekStart(d) === mondayOf(d));
  check(
    "1a. weekStart is the Monday, and agrees with the calendar grid's mondayOf on all seven days",
    agree && week.every((d) => weekStart(d) === monday),
    `${week.map((d) => `${d}→${weekStart(d)}`).join(" ")}`
  );
  check(
    "1b. it is idempotent (a Monday maps to itself)",
    weekStart(monday) === monday && weekStart(weekStart(today)) === monday,
    `weekStart(${monday}) = ${weekStart(monday)}`
  );

  // --- 2/3. one home only ---------------------------------------------------
  const title = `${marker} Steuerausgleich diese Woche`;
  const added = await addWeekTask({ title });
  created.push(added.id);
  const addedRow = await row(added.id);
  check(
    "2. addWeekTask writes a week todo: this week's Monday, NO day",
    addedRow?.planned_week === monday && addedRow?.planned_for === null,
    `week ${addedRow?.planned_week}, day ${addedRow?.planned_for ?? "null"}`
  );

  const view = await getDay(today);
  const inWeek = view.week.some((i) => i.id === added.id);
  const onToday = view.today.some((i) => i.id === added.id);
  const inBacklog = view.backlog.some((i) => i.id === added.id);
  check(
    "3. getDay lists it under the WEEK — and in neither of the other two lists",
    inWeek && !onToday && !inBacklog,
    `week=${inWeek}, today=${onToday}, backlog=${inBacklog}`
  );

  const again = await addWeekTask({ title: `${title}!` });
  const twins = (await db.from("items").select("id").eq("planned_week", monday)).data ?? [];
  check(
    "4. the same intention said twice is ONE row (case, punctuation and spacing ignored)",
    again.id === added.id &&
      twins.filter((r) => (r as { id: string }).id === added.id).length === 1,
    `same id: ${again.id === added.id}`
  );

  // --- 5. "→ today" is a move, not a copy -----------------------------------
  const moved = await moveWeekTaskToDay(added.id, today);
  const movedRow = await row(added.id);
  const afterMove = await getDay(today);
  check(
    "5. the SAME row lands on the day, and the week is cleared in that one write",
    moved.id === added.id &&
      movedRow?.planned_for === today &&
      movedRow?.planned_week === null,
    `id ${moved.id === added.id}, day ${movedRow?.planned_for}, week ${movedRow?.planned_week ?? "null"}`
  );
  check(
    "5b. so it appears under today and no longer under the week",
    afterMove.today.some((i) => i.id === added.id) && !afterMove.week.some((i) => i.id === added.id),
    "moved between the lists, not doubled"
  );

  // --- 6/7/8. the carry rule he chose --------------------------------------
  // "Sie wandern in die neue Woche … nach zwei Wochen ohne Erledigung fallen sie in den Backlog."
  const fresh = await plant(`${marker} frische Vorwoche`, lastMonday, 3);
  const old = await plant(`${marker} alte Vorwoche`, lastMonday, 15);
  const done = await plant(`${marker} erledigt`, lastMonday, 3);
  await db.from("items").update({ status: "done" }).eq("id", done);

  const carried = await carryWeekTodos(monday);
  const freshRow = await row(fresh);
  const oldRow = await row(old);
  const doneRow = await row(done);
  check(
    "6. an undone week todo from last week walks into THIS week",
    freshRow?.planned_week === monday && carried.carried >= 1,
    `week ${freshRow?.planned_week}, carried ${carried.carried}`
  );
  check(
    "7. one that already survived a week falls into the BACKLOG instead",
    oldRow?.planned_week === null && carried.dropped >= 1,
    `week ${oldRow?.planned_week ?? "null"}, dropped ${carried.dropped}`
  );
  check(
    "8. finished work is never carried — a tick is a record, not a debt",
    doneRow?.planned_week === lastMonday && doneRow?.status === "done",
    `week ${doneRow?.planned_week}, status ${doneRow?.status}`
  );

  // --- cleanup --------------------------------------------------------------
  for (const id of created) await deleteItem(id).catch(() => undefined);
  const gone = await db.from("items").select("id").in("id", created);
  const left = (gone.data ?? []).length;
  check("9. every fixture is removed", left === 0, `${left} left`);

  console.log(
    `\n${passed} passed, ${failed} failed ` +
      `(${failed === 0 ? "ALL WEEK-TODO CHECKS PASSED" : "FAILURES ABOVE"})`
  );
  process.exit(failed === 0 ? 0 : 1);
}

main().catch(async (err) => {
  console.error("week-todos test crashed:", err);
  try {
    for (const id of created) await deleteItem(id).catch(() => undefined);
  } catch {
    // best effort
  }
  process.exit(1);
});
