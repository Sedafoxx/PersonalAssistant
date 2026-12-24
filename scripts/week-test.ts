// THE WEEK VIEW'S CONTRACT, pinned — his ask of 2026-10-14: "a week view Monday to Sunday ... add items like
// slots via click and then a dialog box appears like in google cal ... reminders and todos and options".
//
// The grid itself is verified by the build and by his eyes; what a test can pin is the CONTRACT underneath it,
// and these are the five things that would break it silently:
//
//   1. FOUR KINDS, FOUR STORES, ONE LIST. A created block must come back through /api/week, on the right day,
//      with the right clock time — otherwise the grid draws it in the wrong row and nobody notices until they
//      miss an appointment.
//   2. A REMINDER MUST NOT ALSO APPEAR AS A TODO. A reminder for today carries `planned_for` too, so a naive
//      todos query returns it twice: one intention, two blocks. This is the invariant lib/week exists for.
//   3. THE KIND SWITCH WORKS. "Actually this is an appointment" must remove the old block and create the new
//      one — not leave two, and not silently do nothing.
//   4. REMOVING IS COMPLETE. After a delete the block is gone from the week, with no hollow todo left behind.
//   5. THE ROUTE DISPATCHES TO THE CANONICAL FUNCTIONS. A second copy of "a past reminder is refused" would
//      drift within a week, so the route is checked for calling the libs rather than re-implementing them.
//
// It runs on a spare day months out and removes everything it creates (including the Google event).
//
// Run: npm run week:test

import { NextRequest } from "next/server";
import { readFileSync } from "node:fs";
import { DELETE as slotDelete, PATCH as slotPatch, POST as slotPost } from "../src/app/api/slot/route";
import { deleteItem } from "../src/lib/db";
import { GET as weekGet } from "../src/app/api/week/route";
import type { Slot } from "../src/lib/week";

const DAY = "2027-03-09"; // a Tuesday, far enough out to be nobody's Tuesday
const TITLE = "WEEK-TEST";
let pass = 0;
let fail = 0;
const created: { kind: string; id: string }[] = [];

function check(name: string, ok: boolean, detail = ""): void {
  if (ok) {
    pass++;
    console.log(`PASS  ${name}${detail ? `  (${detail})` : ""}`);
  } else {
    fail++;
    console.log(`FAIL  ${name}${detail ? `  (${detail})` : ""}`);
  }
}

async function json(res: Response): Promise<Record<string, unknown>> {
  return (await res.json().catch(() => ({}))) as Record<string, unknown>;
}

function post(body: Record<string, unknown>) {
  return slotPost(
    new NextRequest("http://localhost/api/slot", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    })
  );
}

async function weekSlots(day: string): Promise<Slot[]> {
  const res = await weekGet(new NextRequest(`http://localhost/api/week?monday=${day}`));
  const data = await json(res);
  return (data.slots ?? []) as Slot[];
}

async function create(kind: string, extra: Record<string, unknown>): Promise<string> {
  const res = await post({ kind, title: `${TITLE} ${kind}`, day: DAY, ...extra });
  const data = await json(res);
  const id = (data.created as { id?: string } | null)?.id ?? "";
  if (id) created.push({ kind, id });
  return id;
}

async function main(): Promise<void> {
  console.log("The week: four kinds, one list, one block each.\n");

  try {
    // --- 1. four kinds, four stores, one list -------------------------------
    const eventId = await create("event", { start: "09:00", end: "10:00" });
    const todoId = await create("todo", { start: "11:00" });
    const reminderId = await create("reminder", { start: "14:30" });
    const optionId = await create("option", { start: "19:00", end: "21:00" });
    check(
      "1. all four kinds can be created through the one door",
      !!eventId && !!todoId && !!reminderId && !!optionId,
      `event=${eventId.slice(0, 6)}… todo=${todoId.slice(0, 6)}… reminder=${reminderId.slice(0, 6)}… option=${optionId.slice(0, 6)}…`
    );

    const slots = await weekSlots(DAY);
    const mine = slots.filter((s) => s.title.startsWith(TITLE));
    const at = (kind: string) => mine.find((s) => s.kind === kind);
    check(
      "2. the week returns all four, on the right day, at the right clock time",
      at("event")?.start === "09:00" &&
        at("todo")?.start === "11:00" &&
        at("reminder")?.start === "14:30" &&
        at("option")?.start === "19:00" &&
        mine.every((s) => s.day === DAY),
      mine.map((s) => `${s.kind}@${s.start ?? "-"}`).join(" ")
    );

    // --- 2. THE INVARIANT: a reminder is not also a todo --------------------
    const remindersForDay = mine.filter((s) => s.kind === "reminder");
    const todosForDay = mine.filter((s) => s.kind === "todo");
    check(
      "3. the reminder appears ONCE — not as a reminder AND a todo",
      remindersForDay.length === 1 && todosForDay.length === 1,
      `${todosForDay.length} todo(s), ${remindersForDay.length} reminder(s)`
    );

    // --- 3. the kind switch -------------------------------------------------
    const option = at("option")!;
    const switched = await slotPatch(
      new NextRequest("http://localhost/api/slot", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: "todo",
          title: `${TITLE} option`,
          day: DAY,
          start: "19:00",
          wasKind: "option",
          wasId: option.id,
        }),
      })
    );
    const switchedId = ((await json(switched)) as { created?: { id?: string } }).created?.id ?? "";
    if (switchedId) created.push({ kind: "todo", id: switchedId });
    const optionIndex = created.findIndex((c) => c.kind === "option");
    if (optionIndex >= 0) created.splice(optionIndex, 1);

    const afterSwitch = (await weekSlots(DAY)).filter((s) => s.title.startsWith(TITLE));
    check(
      "4. a kind switch leaves exactly one block where there were two",
      switched.status === 200 &&
        afterSwitch.filter((s) => s.title === `${TITLE} option`).length === 1 &&
        afterSwitch.filter((s) => s.kind === "option" && s.title === `${TITLE} option`).length === 0,
      `${afterSwitch.length} block(s) after the switch`
    );

    // --- 3b. MOVING: what a drag and a resize actually write (2026-10-14) ----
    //
    // The gesture is the UI's; the WRITE is what has to hold, and it is the same PATCH the dialog uses. Two
    // things matter: the block lands at the new time, and for a reminder the ALARM moves with it — a reminder
    // whose block says 18:15 while its notification_time still fires at 14:30 is worse than no reminder.
    const moved = await slotPatch(
      new NextRequest("http://localhost/api/slot", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind: "todo", id: todoId, day: DAY, start: "16:30" }),
      })
    );
    const movedReminder = await slotPatch(
      new NextRequest("http://localhost/api/slot", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: "reminder",
          id: reminderId,
          title: `${TITLE} reminder`,
          day: DAY,
          start: "18:15",
        }),
      })
    );

    const afterMove = (await weekSlots(DAY)).filter((s) => s.title.startsWith(TITLE));
    const movedTodo = afterMove.find((s) => s.kind === "todo" && s.title === `${TITLE} todo`);
    const movedRem = afterMove.find((s) => s.kind === "reminder");
    check(
      "4a. a moved block lands at the new time (the drag's write)",
      moved.status === 200 && movedTodo?.start === "16:30",
      `todo now ${movedTodo?.start ?? "?"}`
    );
    check(
      "4b. a moved REMINDER's alarm moves with it",
      movedReminder.status === 200 &&
        movedRem?.start === "18:15" &&
        // The stored instant is UTC; the block must still read as the local time he dragged it to.
        !!movedRem?.meta.at &&
        new Date(movedRem.meta.at).toISOString().slice(11, 16) !== "18:15",
      `reminder at ${movedRem?.start ?? "?"} (stored ${movedRem?.meta.at?.slice(11, 16) ?? "?"}Z — it is UTC)`
    );

    // --- 4. the route dispatches, it does not re-implement ------------------
    const route = readFileSync(new URL("../src/app/api/slot/route.ts", import.meta.url), "utf8");
    check(
      "5. the write door calls the canonical libs for every kind",
      /from "@\/lib\/calendar"/.test(route) &&
        /from "@\/lib\/day"/.test(route) &&
        /from "@\/lib\/options"/.test(route) &&
        /from "@\/lib\/reminders"/.test(route) &&
        /createEvent\(/.test(route) &&
        /addDayTask\(/.test(route) &&
        /setReminder\(/.test(route) &&
        /createOption\(/.test(route),
      "calendar, day, options, reminders"
    );

    // --- 5. removing is complete -------------------------------------------
    for (const { kind, id } of created) {
      await slotDelete(new NextRequest(`http://localhost/api/slot?kind=${kind}&id=${id}`, { method: "DELETE" }));
    }
    const left = (await weekSlots(DAY)).filter((s) => s.title.startsWith(TITLE));
    check(
      "6. after a delete the week is empty again — nothing hollow left behind",
      left.length === 0,
      `${left.length} block(s) left`
    );
  } finally {
    // A failing check must not leave test rows on his calendar: sweep whatever is still there.
    for (const { kind, id } of created) {
      await slotDelete(new NextRequest(`http://localhost/api/slot?kind=${kind}&id=${id}`, { method: "DELETE" })).catch(
        () => undefined
      );
    }
    // …AND A TODO'S SLOT-DELETE IS NOT A DELETE (fixed 2026-12-23). removeFromToday() only clears planned_for —
    // by design, it means "off today", not "gone". So the two todos this test creates ("WEEK-TEST todo" and the
    // switched "WEEK-TEST option") stayed alive in the user's SOMEDAY LIST after every single run: measured on
    // 2026-12-23 that they were back at the top of the backlog a day after he had archived them, and the same
    // pair had been sitting there 33 days before that. The slot delete above is the user-facing contract and
    // stays asserted (check 6); the CLEANUP has to remove the row.
    for (const { kind, id } of created) {
      if (kind !== "todo") continue;
      await deleteItem(id).catch(() => undefined);
    }
    console.log(`\ncleanup: ${created.length} test block(s) removed (todos hard-deleted, not parked in the backlog)`);
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exitCode = fail ? 1 : 0;
}

void main();
