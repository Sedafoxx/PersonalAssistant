// ONE ITEM, ONE CHECKMARK.
//
// His words, 2026-09-21: "If I resolve the tasks/todos in the Today tab, why aren't they
// resolved in the Todos? I want it to be essentially the same checkmark."
//
// The bug note he wrote (as a note item, with a full spec) guessed the cause was two
// separate records. The measurement says no: both views write `items.status` through the
// same updateItem(). What was broken is that the always-mounted Items list was never TOLD
// about a change made in the Today tab — a propagation bug, fixed in page.tsx with one
// shared refresh signal.
//
// A data test cannot click a checkbox, so it locks the part that has to stay true for that
// UI fix to be sufficient, and that would silently rot if someone reintroduced a second
// flag:
//   1. exactly ONE field carries completion, and both entry points write it;
//   2. ticking does NOT resolve — resolution (which hides the task) is a separate, later
//      event that only the day ending may trigger;
//   3. resolution is reversible and never erases history.
//
// Run: npm run checkmark:test
import { createServiceClient } from "../src/lib/supabase";
import { createItem, getItems, updateItem, deleteItem } from "../src/lib/db";
import { updateDayTask, getDay, resolveFinishedTodos, addDayTask, localDay } from "../src/lib/day";

const db = createServiceClient();
const marker = `checkmark-${Date.now()}`;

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

/** Every column of the row, so a write path's blast radius can be measured exactly. */
async function snapshot(id: string): Promise<Record<string, unknown> | null> {
  const { data } = await db.from("items").select("*").eq("id", id).maybeSingle();
  if (!data) return null;
  const row = { ...(data as Record<string, unknown>) };
  delete row.embedding; // re-embedding noise, not a completion flag
  return row;
}

function changedKeys(before: Record<string, unknown>, after: Record<string, unknown>): string[] {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...keys].filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k])).sort();
}

async function statusOf(id: string): Promise<{ status?: string; resolved_at?: string | null }> {
  const { data } = await db.from("items").select("status,resolved_at").eq("id", id).maybeSingle();
  return (data ?? {}) as { status?: string; resolved_at?: string | null };
}

const yesterday = (() => {
  const d = new Date(`${localDay()}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
})();

async function main(): Promise<void> {
  console.log("one item, one checkmark\n");
  const today = localDay();

  const item = await createItem({
    type: "todo",
    title: `${marker} one checkmark`,
    planned_for: today,
    priority: 3,
  });
  check("seeded a todo planned for today", !!item.id && item.status === "active", item.status);

  const dayBefore = await getDay(today);
  check(
    "it shows up in the Today view while open",
    dayBefore.today.some((i) => i.id === item.id)
  );

  // --- 1. ticking through the DAY path -------------------------------------
  const before = (await snapshot(item.id))!;
  await updateDayTask(item.id, { status: "done" });
  const afterDay = (await snapshot(item.id))!;
  const dayTouched = changedKeys(before, afterDay);

  check(
    "ticking in Today writes the item's own status (the Todos list reads the same field)",
    afterDay.status === "done",
    String(afterDay.status)
  );
  check(
    "…and touches NOTHING else completion-shaped (no second flag, no day-scoped state)",
    dayTouched.every((k) => ["status", "updated_at", "xp_awarded"].includes(k)),
    `changed: ${dayTouched.join(", ")}`
  );
  check(
    "ticking does NOT resolve it — the day is still running and the crossed-out row is the record",
    afterDay.resolved_at == null,
    String(afterDay.resolved_at)
  );

  const dayAfter = await getDay(today);
  check(
    "it stays in Today, now as done",
    dayAfter.today.some((i) => i.id === item.id && i.status === "done")
  );
  const listed = await getItems({ unresolved: true });
  check(
    "and the Items list sees the same 'done' — one truth, two renderings",
    listed.find((i) => i.id === item.id)?.status === "done"
  );

  // --- 2. un-ticking through the ITEMS path (symmetry) --------------------
  await updateItem(item.id, { status: "active" });
  const afterUndo = await statusOf(item.id);
  check(
    "un-ticking from the list returns it to active, with nothing left behind",
    afterUndo.status === "active" && afterUndo.resolved_at == null,
    JSON.stringify(afterUndo)
  );
  const dayUndo = await getDay(today);
  check(
    "and Today shows it open again",
    dayUndo.today.some((i) => i.id === item.id && i.status === "active")
  );

  // --- 3. ticking through the ITEMS path ---------------------------------
  const beforeList = (await snapshot(item.id))!;
  await updateItem(item.id, { status: "done" });
  const afterList = (await snapshot(item.id))!;
  const listTouched = changedKeys(beforeList, afterList);
  check(
    "ticking in the list is the SAME write as ticking in Today",
    afterList.status === "done" &&
      listTouched.every((k) => ["status", "updated_at", "xp_awarded"].includes(k)),
    `changed: ${listTouched.join(", ")}`
  );

  // --- 4. resolution is a separate, later event ---------------------------
  await db.from("items").update({ planned_for: yesterday }).eq("id", item.id);
  const resolved = await resolveFinishedTodos(today);
  check("the day sweep resolves a finished task whose day is over", resolved >= 1, `${resolved} resolved`);

  const afterSweep = await statusOf(item.id);
  check(
    "resolution hides without erasing: status stays done, resolved_at is set",
    afterSweep.status === "done" && !!afterSweep.resolved_at,
    JSON.stringify(afterSweep)
  );
  const daySwept = await getDay(today);
  check(
    "a resolved task leaves the day view",
    !daySwept.today.some((i) => i.id === item.id)
  );
  const all = await getItems({});
  check(
    "history survives: it is still in the items table, just not in the planning view",
    all.some((i) => i.id === item.id)
  );

  // --- 5. reversible, but not a way to cheat the sweep --------------------
  //
  // Two earlier versions of this check were wrong, and both failures were the test's fault,
  // not the code's: the item lives on YESTERDAY now, so (a) it cannot appear in today's day
  // view, and (b) every day read re-runs the sweep, so clearing resolved_at is undone by the
  // very next read. Both of those are the intended design, so they are what gets asserted.
  await db.from("items").update({ resolved_at: null }).eq("id", item.id);
  const planning = await getItems({ unresolved: true });
  check(
    "clearing resolved_at puts it back into planning (hiding was the only thing that happened)",
    planning.some((i) => i.id === item.id),
    `in planning: ${planning.some((i) => i.id === item.id)}`
  );

  const swept = await resolveFinishedTodos(today);
  const afterRevive = await statusOf(item.id);
  check(
    "…and the next sweep puts it away again: a finished task on a past day is not live by default",
    swept >= 1 && afterRevive.resolved_at != null,
    `${swept} re-resolved, resolved_at=${String(afterRevive.resolved_at)}`
  );

  // --- 6. the day a task belongs to is planned_for, NOT a tag --------------
  // addDayTask used to stamp tags: ["today"], and nothing ever read it (the Today view is
  // a planned_for query). So it only accumulated: 84 rows carried it, 74 of them from days
  // that were over, still showing a "today" chip in the item detail while sitting in the
  // backlog. Scrubbing the data without removing the writer would have brought it back
  // tomorrow, so the writer is what this guards.
  const added = await addDayTask({ title: `${marker} added to the day`, planned_for: today });
  check(
    "adding a task to the day sets planned_for",
    added.planned_for === today,
    String(added.planned_for)
  );
  check(
    "…and stamps NO `today` tag (a label the app writes and nobody reads only misleads)",
    !(added.tags ?? []).includes("today"),
    JSON.stringify(added.tags)
  );
  const dayByPlannedFor = await getDay(today);
  check(
    "the day view finds it by planned_for alone",
    dayByPlannedFor.today.some((i) => i.id === added.id)
  );
  await deleteItem(added.id);

  // --- 7. a task already DONE today is not planned again today -------------
  // This is the duplicate mechanism, and it was subtle: findDayTaskByTitle matched OPEN
  // tasks only, so the "never a second copy on the same day" guard forgot a task the moment
  // it was ticked. Plan the day, tick "Frühstück", plan again → the same task, same day,
  // twice. Measured in the store: 7 pairs, every one a pair of DONE rows of a recurring
  // daily item. The window is the whole day now.
  const recurring = `${marker} recurring item`;
  const first = await addDayTask({ title: recurring, planned_for: today });
  await updateDayTask(first.id, { status: "done" });
  const second = await addDayTask({ title: recurring, planned_for: today });
  check(
    "re-planning a task that is already DONE today returns the same row, not a twin",
    second.id === first.id,
    `first=${first.id.slice(0, 8)} second=${second.id.slice(0, 8)}`
  );
  const { count: sameTitle } = await db
    .from("items")
    .select("id", { count: "exact", head: true })
    .eq("type", "todo")
    .ilike("title", recurring);
  check("and exactly one row carries that title", (sameTitle ?? 0) === 1, `${sameTitle} row(s)`);

  // `archived` means "dropped without doing it", so it is the ONE status the guard must
  // ignore — otherwise a dropped task could never be scheduled again.
  await db.from("items").update({ status: "archived" }).eq("id", first.id);
  const afterDrop = await addDayTask({ title: recurring, planned_for: today });
  check(
    "a DROPPED (archived) task can still be scheduled again the same day",
    afterDrop.id !== first.id,
    "the dropped row came back, so a cancelled task would be unrecoverable"
  );
  await db.from("items").delete().like("title", `${recurring}%`);

  await deleteItem(item.id);
  console.log(`\n${checks - failures}/${checks} checks passed`);
  if (failures > 0) process.exitCode = 1;
}

main().catch(async (err) => {
  console.error(err);
  await db.from("items").delete().like("title", `${marker}%`);
  process.exitCode = 1;
});
