// THE FLAME GRID, pinned — four states and the fraction under the flame (2026-11-16).
//
// His spec, in his words:
//   "die flamme fehlt wenn ich heute/die woche/den monat noch nix gemacht hab, sie ist da wenn ich's erledigt hab
//    und sie ist frozen wenn ich das letzte mal … geskippt hab … when eine streak bei duolingo frozen ist, dann
//    heißt das dass ich 1x geskippt hab … ich krieg eine 2. chance. grau heißt ich habs für heute noch nicht
//    erledigt" — and for a 3×-goal the number is "6 1/3".
//
// So what has to hold, and is checked here:
//   · done   — this period counts (flame)
//   · open   — this period open, the last one counted (grey; the streak is alive)
//   · frozen — this period AND the last one open, the one before counted (one skip is rescued, ONCE)
//   · dead   — two skips in a row (the streak is gone)
//   · the number is whole periods plus the fraction in progress ("6 1/3"), never a bare 0.33
//   · a goal sits in the bucket of its PERIOD (day/week/month), one tile only
//   · a milestone tree is not a flame and gets no tile
//
// Pure: no database, no model call. Cheap tier.
//
// Run: node --import tsx scripts/goal-overview-test.ts

import { buildGoalOverview, type EvidenceRow, type GoalRow } from "../src/lib/goal-overview";
import { streakFromKeys, streakView } from "../src/lib/habits";

let passed = 0;
const failures: string[] = [];

function check(name: string, ok: boolean, detail = ""): void {
  if (ok) {
    passed++;
    console.log(`PASS  ${name}${detail ? `  (${detail})` : ""}`);
  } else {
    failures.push(name);
    console.log(`FAIL  ${name}${detail ? `  (${detail})` : ""}`);
  }
}

/** A Monday, so "today", "this week" and the week boundary coincide. */
const TODAY = "2026-11-16";

const goal = (over: Partial<GoalRow> & { id: string }): GoalRow => ({
  title: `Ziel ${over.id}`,
  kind: "habit",
  habit_target: null,
  habit_period: "day",
  target: null,
  status: "active",
  ...over,
});

const ev = (goalId: string, day: string, amount = 1): EvidenceRow => ({ goal_id: goalId, day, amount });

const goals: GoalRow[] = [
  goal({ id: "done", title: "Morgens meditieren" }),
  goal({ id: "open", title: "Eine Seite lesen" }),
  goal({ id: "frozen", title: "Gesund essen" }),
  goal({ id: "dead", title: "Stretchen" }),
  goal({ id: "gym", title: "Muskeln aufbauen", habit_period: "week", habit_target: 3 }),
  goal({ id: "monthly", title: "Mit Gleichgesinnten connecten", habit_period: "month", habit_target: 1 }),
  goal({ id: "month-freeze", title: "Monatlich lesen", habit_period: "month", habit_target: 1 }),
  goal({ id: "tree", title: "In eigene Projekte investieren", kind: "tree", target: 2 }),
];

const evidence: EvidenceRow[] = [
  // done: today and yesterday
  ev("done", TODAY),
  ev("done", "2026-11-15"),
  // open: yesterday only
  ev("open", "2026-11-15"),
  // frozen: the 14th counted, the 15th and 16th are open — one skip, rescued
  ev("frozen", "2026-11-14"),
  // dead: only the 13th — two skips behind it
  ev("dead", "2026-11-13"),
  // gym (3x/week): one day into THIS week, and six complete weeks before it → "6 1/3"
  ev("gym", TODAY),
  ev("gym", "2026-11-09", 3),
  ev("gym", "2026-11-02", 3),
  ev("gym", "2026-10-26", 3),
  ev("gym", "2026-10-19", 3),
  ev("gym", "2026-10-12", 3),
  ev("gym", "2026-10-05", 3),
  // monthly: September and October done, November open
  ev("monthly", "2026-09-20"),
  ev("monthly", "2026-10-02"),
  // monthly frozen: only September — October and November open
  ev("month-freeze", "2026-09-20"),
];

const out = buildGoalOverview(goals, evidence, TODAY);
const all = [...out.today, ...out.week, ...out.month];
const tile = (id: string) => all.find((t) => t.id === id);

console.log("-- 1. the four states --");

check("1a. done: this period counts", tile("done")?.state === "done" && tile("done")?.label === "2", JSON.stringify(tile("done")));

check(
  "1b. open: nothing yet today, the last day counted — the streak is alive",
  tile("open")?.state === "open" && tile("open")?.label === "1",
  JSON.stringify(tile("open"))
);

check(
  "1c. frozen: today AND yesterday open, the day before counted — one skip is rescued",
  tile("frozen")?.state === "frozen" && tile("frozen")?.label === "1",
  JSON.stringify(tile("frozen"))
);

check("1d. dead: two skips in a row", tile("dead")?.state === "dead" && tile("dead")?.label === "0", JSON.stringify(tile("dead")));

console.log("\n-- 2. the number under the flame --");

check(
  "2a. a 3×-week with one day in and six weeks done shows '6 1/3'",
  tile("gym")?.label === "6 1/3",
  `label=${tile("gym")?.label} state=${tile("gym")?.state}`
);

check(
  "2b. …and the flame's size comes from the same fraction (stage 1 of 3)",
  tile("gym")?.stage === 1 && tile("gym")?.target === 3,
  `stage=${tile("gym")?.stage}/${tile("gym")?.target}`
);

check(
  "2c. a period that is DONE has no fraction — '2', not '2 1/1'",
  tile("done")?.label === "2",
  `label=${tile("done")?.label}`
);

console.log("\n-- 3. the buckets --");

check("3a. day period → Heute", out.today.some((t) => t.id === "done"));
check("3b. week period → Diese Woche", out.week.some((t) => t.id === "gym"));
check(
  "3c. month period → Dieser Monat (a real period now, not a cadence)",
  out.month.some((t) => t.id === "monthly")
);
check(
  "3d. a monthly goal has its own four states too",
  tile("monthly")?.state === "open" && tile("monthly")?.label === "2" && tile("month-freeze")?.state === "frozen",
  `monthly=${tile("monthly")?.state}/${tile("monthly")?.label} freeze=${tile("month-freeze")?.state}`
);
check(
  "3e. one goal, one tile",
  all.filter((t) => t.id === "gym").length === 1,
  `${all.filter((t) => t.id === "gym").length}x`
);

console.log("\n-- 4. what must NOT get a flame --");

check(
  "4a. a milestone tree gets no tile (it has no streak to tap)",
  !all.some((t) => t.id === "tree"),
  tile("tree") ? `leaked into ${tile("tree")?.bucket}` : "omitted"
);

console.log("\n-- 5. the order a grid wants --");

check(
  "5a. what he can still do comes first, done last",
  (() => {
    const order = out.today.map((t) => t.state);
    const rank: Record<string, number> = { open: 0, frozen: 1, done: 2, dead: 3 };
    return order.every((s, i) => i === 0 || rank[order[i - 1]] <= rank[s]);
  })(),
  out.today.map((t) => `${t.title.slice(0, 12)}:${t.state}`).join(" | ")
);

console.log("\n-- 6. a freeze is a SECOND CHANCE, not a new start --");

// HIS REPORT, 2026-11-28: "when a streak is frozen, the counter is not reset to 0 but just kept at the same
// number as before."
//
// The STATE was right and the COUNT was not: the walk stopped at the skipped period, so the moment he did the
// period the freeze had bought him, six periods + one skip + today read as "1". A freeze may bridge exactly ONE
// gap; two in a row is still the end of the streak, and the number the chat reports must equal the flame's.
const shiftDay = (day: string, delta: number): string => {
  const [y, m, d] = day.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + delta);
  return dt.toISOString().slice(0, 10);
};
const daysBack = (from: number, to: number): string[] => {
  const out: string[] = [];
  for (let i = from; i <= to; i++) out.push(shiftDay(TODAY, -i));
  return out;
};

// Five periods kept, one skipped (yesterday), then today done: 1 + 5 across the gap.
const bridged = [TODAY, ...daysBack(2, 6)].map((day) => ({ day, amount: 1 }));
const bridgedView = streakView(bridged, "day", null, TODAY);
check(
  "6a. doing the period a freeze bought continues the count (6, not 1)",
  bridgedView.state === "done" && bridgedView.periods === 6 && bridgedView.label === "6",
  `state=${bridgedView.state} label=${bridgedView.label}`
);

// The same rows WITHOUT today are the freeze itself: the number does not drop while it is frozen.
const frozenOnly = daysBack(2, 6).map((day) => ({ day, amount: 1 }));
const frozenView = streakView(frozenOnly, "day", null, TODAY);
check(
  "6b. frozen keeps the number it had before the skip",
  frozenView.state === "frozen" && frozenView.periods === 5 && frozenView.label === "5",
  `state=${frozenView.state} label=${frozenView.label}`
);

// TWO skips are not a freeze: today counts 1 and the old run is gone, not resurrected.
const twoGaps = [TODAY, ...daysBack(3, 7)].map((day) => ({ day, amount: 1 }));
const twoGapView = streakView(twoGaps, "day", null, TODAY);
check(
  "6c. two missed periods are still the END of the old streak (count 1, not 5)",
  twoGapView.state === "done" && twoGapView.periods === 1,
  `state=${twoGapView.state} label=${twoGapView.label}`
);

// …and the number the CHAT reports is the same walk, so the two can never disagree again.
check(
  "6d. the chat's streak and the flame's label agree",
  streakFromKeys(new Set(bridged.map((r) => r.day)), "day", TODAY) === bridgedView.periods &&
    streakFromKeys(new Set(twoGaps.map((r) => r.day)), "day", TODAY) === twoGapView.periods,
  `bridged ${streakFromKeys(new Set(bridged.map((r) => r.day)), "day", TODAY)}, two gaps ${streakFromKeys(new Set(twoGaps.map((r) => r.day)), "day", TODAY)}`
);

console.log(
  failures.length === 0
    ? `\n${passed} passed, 0 failed`
    : `\n${passed} passed, ${failures.length} failed (FAILURES ABOVE)`
);
process.exit(failures.length === 0 ? 0 : 1);
