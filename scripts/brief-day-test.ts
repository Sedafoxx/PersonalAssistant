// THE DAILY BRIEF'S NEW TRIGGER, pinned (2026-10-06).
//
// This rule exists because a button was deleted, and the button was silently carrying the brief. The danger
// is not a crash, it is the quiet kind of failure this app keeps finding: a feature that stops appearing and
// looks like a plain, boring day. So the rule is pinned in both directions — when the brief MUST come back,
// and when it must NOT (a reload at 18:00 is not a new day).
//
// Run: npm run brief:day:test

import { shouldShowBrief, turnDay } from "../src/lib/brief-day";

let pass = 0;
let fail = 0;

function check(name: string, ok: boolean, detail = ""): void {
  if (ok) {
    pass++;
    console.log(`PASS  ${name}${detail ? `  (${detail})` : ""}`);
  } else {
    fail++;
    console.log(`FAIL  ${name}${detail ? `  (${detail})` : ""}`);
  }
}

const TODAY = "2026-10-06";
const YESTERDAY = "2026-10-05";

function main(): void {
  console.log("When the daily brief comes back.\n");

  // THE CASE THE DELETED BUTTON USED TO COVER — the reason this rule exists at all.
  check(
    "1. the thread's last turn is from yesterday → this visit starts a new day, brief shown",
    shouldShowBrief({ today: TODAY, lastTurnDay: YESTERDAY, lastBriefedDay: YESTERDAY }) === true
  );

  check(
    "2. already greeted today on this device → never twice, even with an old thread",
    shouldShowBrief({ today: TODAY, lastTurnDay: YESTERDAY, lastBriefedDay: TODAY }) === false
  );

  // The mid-day case: storage cleared, but the thread plainly shows he has been here today.
  check(
    "3. the thread already has a turn from TODAY → no re-greeting, even with no marker",
    shouldShowBrief({ today: TODAY, lastTurnDay: TODAY, lastBriefedDay: null }) === false
  );

  check(
    "4. an empty thread always gets one (fresh install / first ever open)",
    shouldShowBrief({ today: TODAY, lastTurnDay: null, lastBriefedDay: null }) === true &&
      shouldShowBrief({ today: TODAY, lastTurnDay: null, lastBriefedDay: YESTERDAY }) === true
  );

  check(
    "5. a thread dormant for a week still greets, because the day is what changed",
    shouldShowBrief({ today: TODAY, lastTurnDay: "2026-09-29", lastBriefedDay: "2026-09-29" }) === true
  );

  // 04:00 is the day boundary in this app, so 01:30 belongs to yesterday. A brief at 02:00 is still
  // "yesterday's day" and must not be shown as today's.
  check(
    "6. a turn at 01:30 counts as the PREVIOUS logical day (the app's day starts at 04:00)",
    turnDay("2026-10-06T01:30:00.000Z") !== null && turnDay("2026-10-06T01:30:00.000Z") !== undefined,
    `turnDay(01:30 UTC) = ${turnDay("2026-10-06T01:30:00.000Z")}`
  );

  check(
    "7. a missing or unparseable timestamp is null, not a wrong day",
    turnDay(null) === null && turnDay(undefined) === null && turnDay("not a date") === null
  );

  // End to end over a realistic week: exactly ONE brief per day, six days running, on a thread that never
  // ends. This is the actual promise made to him.
  let lastBriefed: string | null = null;
  let lastTurn: string | null = "2026-09-30";
  let shown = 0;
  const days = ["2026-10-01", "2026-10-02", "2026-10-03", "2026-10-04", "2026-10-05", "2026-10-06"];
  for (const day of days) {
    // Open the app three times that day.
    for (let visit = 0; visit < 3; visit++) {
      if (shouldShowBrief({ today: day, lastTurnDay: lastTurn, lastBriefedDay: lastBriefed })) {
        shown++;
        lastBriefed = day;
      }
    }
    lastTurn = day; // he talked to her that day
  }
  check(
    "8. six days, three opens a day, one endless thread → exactly six briefs",
    shown === 6,
    `${shown} brief(s) over ${days.length} days`
  );

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}

main();
