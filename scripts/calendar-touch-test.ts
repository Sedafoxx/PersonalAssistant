// THE CALENDAR TAB, AS HE USES IT (his report, 2026-12-07, verbatim):
//
//   "bzgl calendar tab hier, es ist noch nicht benutzer freundlich. wenn ich scrollen will, verschieb ich manchmal
//    events. normalerweise sollt ich zum verschieben ein event halten und dann erst wirds verschiebbar. ausserdem
//    brauch ich einen day view weil manchmal gibt es parallele events wo ich dann nix sehe wenn sie übereinander sind"
//
// Two failures, two guards:
//   1. SCROLLING MUST SCROLL. The old code armed a move on `pointerdown` and the block carried `touch-none`, so a
//      swipe that began on an appointment could never scroll the grid — it moved the appointment. The gesture is now
//      decided in JS: nothing is captured or prevented until a 260 ms hold has passed, a swipe past 10 px before then
//      is a scroll. This file pins the code shape, because a gesture cannot be unit-tested without a browser.
//   2. PARALLEL EVENTS MUST BE SEEN. lib/day-lanes splits overlapping blocks into lanes; the day view gives them the
//      full width. The lane maths is pure, so it IS tested here with the cases that actually happen in his week.

import { readFileSync } from "node:fs";
import { laneLayout } from "../src/lib/day-lanes";
import { shiftIsoDay, weekMonday } from "../src/lib/dates";

let passed = 0;
let failed = 0;

function check(name: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (ok) passed++;
  else failed++;
}

const read = (p: string): string => readFileSync(p, "utf8");

/** The CODE, not the prose: the comments legitimately NAME `touch-none` and `pointerdown` while explaining the bug. */
function code(src: string): string {
  return src
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
}

const slot = (id: string, start: string | null, end: string | null) => ({ id, start, end });

function laneChecks(): void {
  // 5a: two blocks at the same hour — the exact case he could not see.
  const two = laneLayout([slot("a", "18:00", "19:00"), slot("b", "18:00", "19:00")]);
  check(
    "5a two parallel blocks get a lane each (0/2 and 1/2)",
    two.get("a")?.lane === 0 && two.get("b")?.lane === 1 && two.get("a")?.lanes === 2 && two.get("b")?.lanes === 2,
    JSON.stringify([two.get("a"), two.get("b")])
  );

  // 5b: three parallel — his Thursday (KSA, Drag Lab, Daniela) is exactly this.
  const three = laneLayout([slot("a", "18:00", "21:00"), slot("b", "19:00", "22:00"), slot("c", "20:30", "23:00")]);
  check(
    "5b three overlapping blocks need three lanes",
    three.get("a")?.lanes === 3 && three.get("c")?.lane === 2,
    JSON.stringify([three.get("a"), three.get("b"), three.get("c")])
  );

  // 5c: a short block INSIDE a long one takes the second lane, and the long one keeps the first.
  const inside = laneLayout([slot("long", "09:00", "12:00"), slot("short", "10:00", "10:15")]);
  check("5c a short block inside a long one sits beside it", inside.get("long")?.lane === 0 && inside.get("short")?.lane === 1);

  // 5d: two separate clusters do NOT share a lane count — otherwise one overlap would narrow the whole day.
  const apart = laneLayout([slot("a", "09:00", "10:00"), slot("b", "12:00", "13:00")]);
  check("5d blocks that never touch keep the full width", apart.get("a")?.lanes === 1 && apart.get("b")?.lanes === 1);

  // 5e: back-to-back is not overlap (10:00 ends where 10:00 starts).
  const touching = laneLayout([slot("a", "09:00", "10:00"), slot("b", "10:00", "11:00")]);
  check("5e a block that starts as another ends needs no lane", touching.get("a")?.lanes === 1 && touching.get("b")?.lanes === 1);

  // 5f: a reminder has no end — it is a moment, and two at 09:00 must still split.
  const reminders = laneLayout([slot("a", "09:00", null), slot("b", "09:00", null)]);
  check("5f a block without an end still occupies its moment", reminders.get("a")?.lanes === 2 && reminders.get("b")?.lanes === 2);

  // 5g: the all-day row has no clock — it must not be forced into a lane.
  const untimed = laneLayout([slot("a", null, null)]);
  check("5g an untimed block is not laid out on the clock", untimed.size === 0);
}

/**
 * 9. TURNING AN ALL-DAY EVENT INTO A TIMED ONE (2026-12-10). Measured against the real calendar on a scratch event:
 * `events.patch` does timed → timed and all-day → all-day, but all-day → timed answers "Invalid start time." with a
 * timeZone, without it, and with a full +02:00 offset. `events.update` with a full body does it. His 2026-12-09 turn
 * needed exactly this (an all-day birthday that got a time) and paid for it with three identical retries plus
 * delete-and-recreate. Pinned as code shape, because the API itself is not reachable from a test.
 */
function updateChecks(): void {
  const calendar = code(read("src/lib/calendar.ts"));
  const raw = read("src/lib/calendar.ts");

  check(
    "9a the patch is still the first route (only a rejected start/end changes it)",
    calendar.includes("calendar.events.patch") && calendar.includes("if (!start || status !== 400) throw err")
  );
  check(
    "9b a mode change falls back to a FULL update that keeps the other fields",
    calendar.includes("calendar.events.get") &&
      calendar.includes("calendar.events.update") &&
      calendar.includes("current.data.summary") &&
      calendar.includes("current.data.location")
  );
  check(
    "9c the measurement is written down, so nobody 'simplifies' it back to patch",
    raw.includes("Invalid start time") && /all-day event into a timed one/i.test(raw)
  );
}

function calendarChecks(): void {
  check("6a Monday is its own week start", weekMonday("2026-12-07") === "2026-12-07");
  check("6b Sunday belongs to the week that ends", weekMonday("2026-12-13") === "2026-12-07", weekMonday("2026-12-13"));
  check("6c stepping across a month boundary", shiftIsoDay("2026-11-30", 1) === "2026-12-01", shiftIsoDay("2026-11-30", 1));
  check("6d stepping across a year boundary", shiftIsoDay("2026-12-31", 1) === "2027-01-01", shiftIsoDay("2026-12-31", 1));
  check("6e back over a leap day", shiftIsoDay("2028-03-01", -1) === "2028-02-29", shiftIsoDay("2028-03-01", -1));
}

function wiringChecks(): void {
  const week = code(read("src/components/calendar/WeekView.tsx"));
  const raw = read("src/components/calendar/WeekView.tsx");

  check("7a the block no longer refuses the browser's touch actions (`touch-none` was the bug)", !week.includes("touch-none"));
  check(
    "7b a touch gesture only becomes a move after the HOLD (timer, then arm)",
    /LONG_PRESS_MS\s*=\s*\d+/.test(week) && week.includes("window.setTimeout(arm, LONG_PRESS_MS)")
  );
  check(
    "7c a swipe before the hold is left to the browser — the listener is NON-PASSIVE so it could preventDefault",
    week.includes('"touchmove", onTouchMove, { passive: false }')
  );
  check(
    "7d after the hold, movement is prevented and drags",
    /if \(e\.cancelable\) e\.preventDefault\(\)/.test(week) && week.includes("onDragMove(touch)")
  );
  check(
    "7e the mouse keeps dragging without a hold (it cannot scroll by dragging)",
    week.includes('e.pointerType !== "mouse"')
  );
  check("7f the blocks carry the ids the touch handler resolves, and the grip is marked", week.includes("data-slot-id") && week.includes("data-slot-grip"));

  // The day view: one column at full width, switchable.
  check(
    "8a a Tag/Woche switch exists and really switches the view",
    week.includes("openDayView") && week.includes('setView("week")') && /[\s>]Tag[\s<]/.test(raw) && /[\s>]Woche[\s<]/.test(raw)
  );
  check("8b one column means one column: the template follows columns.length", week.includes("repeat(${Math.max(1, columns.length)}"));
  check("8c the day view steps a DAY, the week view a WEEK", week.includes("setDay((d) => shiftIsoDay(d, -1))") && week.includes("moveWeek(-1)"));
  check("8d the day view asks for the week containing that day", week.includes("weekMonday(day)"));
  check("8e overlapping blocks are drawn in lanes in BOTH views", week.includes("renderBlock(slot, lanesByDay.get(day)?.get(slot.id))"));
  check("8f a sideways move in the day view cannot change the day", week.includes("columns.length > 1 ? Math.round(dx / columnWidth()) : 0"));
}

laneChecks();
calendarChecks();
updateChecks();
wiringChecks();
console.log(`\n${passed} passed, ${failed} failed`);
process.exitCode = failed === 0 ? 0 : 1;
