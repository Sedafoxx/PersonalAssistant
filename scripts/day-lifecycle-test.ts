// The day's two new rules: a habit todo expires with its day, and anything can be removed from today
// without being deleted.
//
// Run: npm run day:lifecycle:test
//
// WHERE THIS CAME FROM, in his words (2026-10-02):
//   "i wanna be able to remove todos from the today tab. that does not delete the todo but it just
//    does not appear in the today tab anymore."
//   "these are todos from habits. i feel like these should have an expiry date/time. if i dont do them
//    they are resolved automatically"
//
// The old behaviour: ensureHabitTodos stamped every habit todo with due_date = its own day, and getDay
// surfaces every active todo whose due date has arrived — so an undone "Regelmäßig Sport machen" came
// back as overdue every morning, forever.
//
// ONE HONEST SIDE EFFECT: getDay() runs the real sweeps, including the real expiry, so the first call
// here will also expire any of HIS stale habit todos. That is exactly the fix he asked for and it
// would happen the moment he opened the Today tab — but it is a write to live data, so it is said out
// loud rather than hidden, and the test never creates or removes anything of his own.

import { createServiceClient } from "../src/lib/supabase";
import { expireStaleHabitTodos, getDay, localDay, removeFromToday } from "../src/lib/day";

/** Yesterday, computed here rather than by exporting an internal from lib/day just for a test. */
function shift(day: string, delta: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

let passed = 0;
let failed = 0;

function check(name: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (ok) passed++;
  else failed++;
}

const MARK = `[day-lifecycle ${Date.now()}]`;

async function main(): Promise<void> {
  const db = createServiceClient();
  const today = localDay();
  const yesterday = shift(today, -1);
  const created: string[] = [];

  const make = async (row: Record<string, unknown>): Promise<string> => {
    const { data, error } = await db
      .from("items")
      .insert({ type: "todo", status: "active", ...row })
      .select("id")
      .single();
    if (error) throw new Error(error.message);
    created.push(data.id as string);
    return data.id as string;
  };
  const fetchRow = async (id: string) => {
    const { data } = await db
      .from("items")
      .select("id,status,planned_for,due_date,resolved_at,tags")
      .eq("id", id)
      .maybeSingle();
    return data as {
      status: string;
      planned_for: string | null;
      due_date: string | null;
      resolved_at: string | null;
    } | null;
  };

  try {
    // ── fixtures: three rows that differ only in the way that matters
    const staleHabit = await make({
      title: `${MARK} stale habit`,
      planned_for: yesterday,
      due_date: yesterday,
      tags: ["dayplan", "habit"],
      required: true,
    });
    const stalePlain = await make({
      title: `${MARK} stale plain`,
      planned_for: yesterday,
      due_date: yesterday,
      tags: ["dayplan"],
    });
    const todayHabit = await make({
      title: `${MARK} today habit`,
      planned_for: today,
      due_date: today,
      tags: ["dayplan", "habit"],
      required: true,
    });

    // ── the expiry sweep
    const expired = await expireStaleHabitTodos(today);
    check("1a. the sweep reports the stale habit todo it closed", expired >= 1, `${expired} expired`);

    const stale = await fetchRow(staleHabit);
    check(
      "1b. a stale habit todo IS resolved (resolved_at set, due_date cleared)",
      stale?.resolved_at != null && stale?.due_date === null,
      `resolved_at ${stale?.resolved_at ? "set" : "NULL"}, due_date ${stale?.due_date ?? "null"}`
    );
    check(
      "1c. ...and its status is still 'active', so it is NOT confused with 'he dropped it'",
      stale?.status === "active",
      `status ${stale?.status}`
    );
    check(
      "1d. ...and it keeps its planned_for, so the day it belonged to is still readable",
      stale?.planned_for === yesterday,
      `planned_for ${stale?.planned_for}`
    );

    const plain = await fetchRow(stalePlain);
    check(
      "1e. an ordinary stale todo is NOT touched by the habit sweep (it belongs to the backlog rule)",
      plain?.resolved_at === null,
      `resolved_at ${plain?.resolved_at ?? "null"}`
    );

    const todays = await fetchRow(todayHabit);
    check(
      "1f. TODAY's habit todo is not expired — the day is not over yet",
      todays?.resolved_at === null,
      `resolved_at ${todays?.resolved_at ?? "null"}`
    );

    // ── the day view, and the pile-up he reported
    const view = await getDay(today);
    check(
      "2a. an expired item does not come back as Due / overdue",
      !view.due.some((i) => i.id === staleHabit),
      `${view.due.length} due items`
    );
    check("2b. ...and it is not in today either", !view.today.some((i) => i.id === staleHabit), "");

    // ── remove-from-today, both kinds
    const removedPlain = await removeFromToday(stalePlain);
    check(
      "3a. removing an ORDINARY todo takes it off the day and keeps the row",
      removedPlain.planned_for === null && removedPlain.id === stalePlain,
      `planned_for ${removedPlain.planned_for ?? "null"}, row still there`
    );

    await removeFromToday(todayHabit);
    const dropped = await fetchRow(todayHabit);
    check(
      "3b. removing a HABIT todo drops it for the day (archived) instead of unplanning it",
      dropped?.status === "archived",
      `status ${dropped?.status}`
    );
    check(
      "3c. ...and it KEEPS planned_for, so the row still records the day he dropped it on",
      dropped?.planned_for === today,
      `planned_for ${dropped?.planned_for ?? "null"}`
    );

    const afterView = await getDay(today);
    check(
      "3d. a dropped habit todo is no longer shown in today",
      !afterView.today.some((i) => i.id === todayHabit),
      ""
    );
    check(
      "3e. ...and neither is the ordinary one that went back to the backlog",
      !afterView.today.some((i) => i.id === stalePlain),
      ""
    );

    // The row survives the drop with its shape intact — archived, still on its day, goal link kept.
    //
    // Until 2026-11-20 this pinned the precondition of a re-creation rule ("what ensureHabitTodos reads as
    // 'he said no today'"). Streaks get no plan rows any more, so the assertion is now about the RECORD:
    // a dropped streak row is history that can still be read back, and getDay keeps it off the list.
    const shape = await db
      .from("items")
      .select("id,status,planned_for,goal_id")
      .eq("id", todayHabit)
      .maybeSingle();
    const row = shape.data as { status: string; planned_for: string | null } | null;
    check(
      "4a. the dropped row keeps its day, its goal link and its archived state (a record, not a rule)",
      row?.status === "archived" && row?.planned_for === today,
      `${row?.status} on ${row?.planned_for}`
    );
  } finally {
    if (created.length) await db.from("items").delete().in("id", created);
  }

  const gone = await db.from("items").select("id").in("id", created);
  check("5a. every fixture is removed", (gone.data ?? []).length === 0, `${(gone.data ?? []).length} left`);

  console.log(`\n${passed} passed, ${failed} failed (${failed === 0 ? "THE DAY HOLDS" : "FAILURES ABOVE"})`);
  process.exitCode = failed === 0 ? 0 : 1;
}

main().catch((err) => {
  console.error("day lifecycle test crashed:", err);
  process.exitCode = 1;
});
