// The due-date bug he reported twice on 2026-10-03, pinned so it cannot come back.
//
// His words: "Es gibt Müll entsorgen als To-Do, aber es war nicht in meinem Today Tab. … ich hab's jetzt
// gemacht, aber keine Ahnung, wo ich das jetzt wegstreichen soll." He had me file it as an idea for the
// coding agent ("To-dos mit Fälligkeit heute … tauchen dadurch nicht im Today-Tab auf").
//
// The idea guessed the cause was planned_for = null. The real cause was worse and simpler: `due_date` is a
// timestamptz, so it arrives as "2026-10-03T12:00:00+00:00", and every comparison against a day string was
// a STRING comparison — false for its own day. The whole due net matched nothing, for every row, always.
//
// Pure checks: no database, no clock of its own beyond the injected `from`.
//
// Run: npm run due:test

import { dueDay, daysUntil, countdownLabel, isDueSoon } from "../src/lib/dates";

let pass = 0;
let fail = 0;
function check(label: string, ok: boolean, detail?: string) {
  if (ok) {
    pass++;
    console.log(`  PASS  ${label}`);
  } else {
    fail++;
    console.log(`  FAIL  ${label}${detail ? ` — ${detail}` : ""}`);
  }
}

const T = "2026-10-03";
const TS = "2026-10-03T12:00:00+00:00";

console.log("DUE DATES — the shapes a timestamptz column actually returns\n");

// 1. THE REGRESSION ITSELF. If this first check ever starts failing, the format changed and the day the
//    bug existed has moved — which is worth knowing out loud rather than silently.
check("the old comparison really was false for its own day", !(TS <= T), `"${TS}" <= "${T}"`);
check("...and would have been true for a plain date", "2026-10-03" <= T);
// THE ASYMMETRY IS THE POINT. The bug was not "no deadlines ever showed" — it was "the one due TODAY never
// did", because an earlier day differs in its digits and passes. That is exactly what he complained about,
// and pinning it here stops anyone from "fixing" the test by asserting the wrong failure.
check("an EARLIER day passed by luck, which is why only today looked broken", "2026-10-02T00:00:00+00:00" <= T);
check("...so the net hid precisely the day he was living", !(TS <= T) && "2026-10-02T00:00:00+00:00" <= T);

// 2. dueDay resolves both shapes to one calendar day.
check("a timestamp resolves to its day", dueDay(TS) === T, String(dueDay(TS)));
check("a plain date passes through", dueDay(T) === T, String(dueDay(T)));
check("a Date resolves too", dueDay(new Date("2026-10-03T12:00:00Z")) === T, String(dueDay(new Date("2026-10-03T12:00:00Z"))));
check("nothing in, nothing out", dueDay(null) === null && dueDay("") === null && dueDay("nonsense") === null);
check("...so the net's comparison now works", (dueDay(TS) ?? "") <= T);

// 3. HIS zone, not UTC. A deadline at 22:30Z is 00:30 in Vienna — the NEXT day for him, which the raw UTC
//    date part gets wrong. Two hours a night, that is the difference between "due today" and "overdue".
check("late-evening UTC belongs to his next day", dueDay("2026-10-03T22:30:00+00:00") === "2026-10-04", String(dueDay("2026-10-03T22:30:00+00:00")));
check("...and the reverse: 21:30Z is still the same evening", dueDay("2026-10-03T21:30:00+00:00") === "2026-10-03", String(dueDay("2026-10-03T21:30:00+00:00")));

// 4. THE DOWNSTREAM, which was dead for the same reason: countdowns never appeared at all.
const from = new Date("2026-10-03T09:00:00Z");
check("daysUntil now reads a timestamp", daysUntil(TS, from) === 0, String(daysUntil(TS, from)));
check("a past timestamp is overdue, not null", daysUntil("2026-10-02T00:00:00+00:00", from) === -1, String(daysUntil("2026-10-02T00:00:00+00:00", from)));
check("tomorrow counts as 1", daysUntil("2026-10-04T00:00:00+00:00", from) === 1, String(daysUntil("2026-10-04T00:00:00+00:00", from)));
check("countdownLabel is no longer null for a timestamp", countdownLabel(TS, from) === "Due today", String(countdownLabel(TS, from)));
check("isDueSoon fires for a timestamp", isDueSoon(TS, 2, from) === true);
check("an invalid date is still never due", daysUntil("nonsense", from) === null && isDueSoon("nonsense", 2, from) === false);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
