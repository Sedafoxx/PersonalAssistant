// THE CHAT'S DAY DIVIDERS, pinned — including the two cases that decide whether they look right.
//
// (2026-10-06) His ask was a WhatsApp-style date separator "when a new day starts". In a thread that never
// ends, that label is the only thing that makes "yesterday" and "an hour ago" distinguishable, so it has to
// appear exactly once per day change and never in the middle of a live session.
//
// Run: npm run chat:days:test

import { dayDividerLabel, dayDividerLabels, dayWindowStart, withinLastDays } from "../src/lib/chat-days";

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

/** A LOCAL timestamp, so the test means the same thing in every timezone (logicalDay is local). */
const at = (y: number, m: number, d: number, h = 12, min = 0) =>
  new Date(y, m - 1, d, h, min).toISOString();

function main(): void {
  console.log("Date separators in the thread.\n");

  const now = new Date(2026, 9, 6, 15, 0); // 6 Oct 2026, 15:00 local

  // 1. THE PLAIN CASE: nothing, then a message from two days ago, then today's turns.
  const labels = dayDividerLabels(
    [
      { at: at(2026, 10, 4) },
      { at: at(2026, 10, 4) },
      { at: at(2026, 10, 6) },
      { at: at(2026, 10, 6) },
    ],
    now
  );
  check(
    "1. a label ONLY where the day changes — twice here, not once per message",
    labels[0] !== null && labels[1] === null && labels[2] !== null && labels[3] === null,
    JSON.stringify(labels)
  );

  check(
    "2. the words are the ones a person uses: Today, Yesterday, then a weekday and a date",
    dayDividerLabel("2026-10-06", "2026-10-06", "2026-10-05") === "Today" &&
      dayDividerLabel("2026-10-05", "2026-10-06", "2026-10-05") === "Yesterday" &&
      dayDividerLabel("2026-10-04", "2026-10-06", "2026-10-05") === "Sun, 4 Oct",
    `${dayDividerLabel("2026-10-04", "2026-10-06", "2026-10-05")}`
  );

  // THE CASE THAT MATTERS MOST IN A LIVE SESSION, and it is why untimed messages inherit the previous
  // message's day: the turns he sends from this screen have no server timestamp yet.
  const live = dayDividerLabels(
    [{ at: at(2026, 10, 6) }, {}, { at: at(2026, 10, 6) }, {}, {}, { at: at(2026, 10, 6) }],
    now
  );
  check(
    "3. a live session's untimed messages never invent a divider of their own",
    live.filter((l) => l !== null).length === 1,
    `${live.filter((l) => l !== null).length} divider(s) in 6 messages`
  );

  // THE 04:00 DAY BOUNDARY. A conversation at 01:30 belongs to the day that is ending — the same rule his
  // reflection follows — so at 15:00 the next day it reads as "Yesterday", not "Today".
  const across = dayDividerLabels([{ at: at(2026, 10, 6, 1, 30) }], now);
  check(
    "4. a 01:30 message counts as the PREVIOUS day (the app's day starts at 04:00)",
    across[0] === "Yesterday",
    `${across[0]}`
  );

  const justAfter = dayDividerLabels([{ at: at(2026, 10, 6, 4, 30) }], now);
  check(
    "5. a 04:30 message is today, one hour later than the case above",
    justAfter[0] === "Today",
    `${justAfter[0]}`
  );

  // 6. Garbage or absent timestamps must produce no label and no crash — this runs on every render.
  const junk = dayDividerLabels([{ at: "not a date" }, { at: null }, {}], now);
  check(
    "6. unparseable and missing timestamps render nothing instead of throwing",
    junk.length === 3 && junk.every((l) => l === null),
    JSON.stringify(junk)
  );

  check("7. an empty thread produces nothing", dayDividerLabels([], now).length === 0);

  // THE PROMISE, over a week of one endless thread: one divider per day it spans.
  const week: { at: string }[] = [];
  for (const day of [1, 2, 3, 4, 5, 6]) {
    week.push({ at: at(2026, 10, day, 9, 0) }, { at: at(2026, 10, day, 21, 0) });
  }
  const weekLabels = dayDividerLabels(week, now);
  check(
    "8. six days of an endless thread → exactly six separators",
    weekLabels.filter((l) => l !== null).length === 6,
    `${weekLabels.filter((l) => l !== null).length} separators over ${week.length} messages`
  );

  // 9. THE WINDOW BOUNDARY IS THE SAME ONE THE DIVIDERS USE, so "the last 2 days" means one thing in
  //    the UI, in Nova's context and in a review fetch — instead of 40 turns here and a raw 48h there.
  check(
    "9. dayWindowStart lands on the 04:00 app-day boundary",
    dayWindowStart(2, new Date(2026, 9, 6, 15, 0)) === "2026-10-05" &&
      dayWindowStart(1, new Date(2026, 9, 6, 15, 0)) === "2026-10-06",
    `2d→${dayWindowStart(2, new Date(2026, 9, 6, 15, 0))}, 1d→${dayWindowStart(1, new Date(2026, 9, 6, 15, 0))}`
  );
  check(
    "10. a 1-day window uses the 04:00 boundary: 05:00 today is in, 01:30 today is yesterday (out)",
    withinLastDays(
      [{ at: at(2026, 10, 6, 5, 0) }, { at: at(2026, 10, 6, 1, 30) }, { at: at(2026, 10, 5, 12, 0) }],
      1,
      new Date(2026, 9, 6, 15, 0)
    ).length === 1,
    "only the 05:00 turn is inside today's app-day"
  );

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}

main();
