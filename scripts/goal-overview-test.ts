// THE THREE HORIZONS, pinned (2026-11-09).
//
// His ask: "Today-Tab soll beim Runterscrollen die Ziele featuren: oben die heutigen Tagesziele (die Streaks, die
// heute leben), beim Weiterscrollen Wochen- und Monatsziele mit Fortschritt (z.B. '1/1 diese Woche'), nicht nur als
// leere Liste." Plus the condition that makes it hard: "Tagesansicht darf nicht zugemüllt werden."
//
// What can go wrong, and is therefore checked here:
//   · a goal lands in TWO buckets (the same goal three times is the opposite of a stair),
//   · a goal lands in a bucket nobody can name (invented horizons — the calendar's old sin),
//   · the week/month numbers come from a stored counter instead of the evidence inside the period,
//   · "1/1 diese Woche" says 1/0 or 4/3 because the units of another week were counted.
//
// The grouping is a pure function, so this needs no database and no model call: it is in the cheap tier.
//
// Run: node --import tsx scripts/goal-overview-test.ts

import { buildGoalOverview, type EvidenceRow, type GoalRow, type StreakFacts } from "../src/lib/goal-overview";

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

// A Monday, so "this week" and "today" coincide and the arithmetic is not timezone luck.
const TODAY = "2026-11-09";

const goal = (over: Partial<GoalRow> & { id: string }): GoalRow => ({
  title: `Ziel ${over.id}`,
  kind: "habit",
  cadence: null,
  progress: 0,
  target: null,
  habit_target: null,
  habit_period: "day",
  status: "active",
  ...over,
});

const goals: GoalRow[] = [
  // a day streak kept today
  goal({ id: "day-kept", title: "Morgens meditieren", habit_target: 1 }),
  // a day streak whose last day was yesterday: alive, still open today
  goal({ id: "day-open", title: "Eine Seite lesen", habit_target: 1 }),
  // a weekly habit with target 1, already met this week
  goal({
    id: "week-met",
    title: "Regelmäßig Sport machen",
    habit_period: "week",
    habit_target: 1,
    target: 1,
    progress: 6,
  }),
  // a weekly habit with target 3, one workout so far this week
  goal({ id: "week-part", title: "Muskeln aufbauen", habit_period: "week", habit_target: 3 }),
  // a monthly one: cadence is the only monthly notion the data has
  goal({ id: "month-tree", title: "In mein Zuhause investieren", kind: "tree", cadence: "monthly", target: 2, progress: 1 }),
  // a tree with NO monthly cadence — no horizon this view can name, so it must not appear
  goal({ id: "tree-plain", title: "In eigene Projekte investieren", kind: "tree", progress: 2 }),
  // archived: never shown
  goal({ id: "archived", title: "Altes Ziel", status: "archived" }),
  // a weekly goal that ALSO carried a monthly cadence: month wins, one bucket only
  goal({ id: "both-horizons", title: "Zeit mit Freunden genießen", habit_period: "week", habit_target: 1, cadence: "monthly" }),
];

const facts = new Map<string, StreakFacts>([
  ["day-kept", { streak: 12, lastDay: TODAY, period: "day" }],
  ["day-open", { streak: 3, lastDay: "2026-11-08", period: "day" }],
  ["week-met", { streak: 2, lastDay: TODAY, period: "week" }],
  ["week-part", { streak: 1, lastDay: "2026-11-02", period: "week" }],
  ["both-horizons", { streak: 1, lastDay: TODAY, period: "week" }],
]);

const evidence: EvidenceRow[] = [
  // this week (the week starts TODAY, so only the 9th counts)
  { goal_id: "week-met", day: TODAY, amount: 1 },
  { goal_id: "week-part", day: TODAY, amount: 1 },
  { goal_id: "both-horizons", day: TODAY, amount: 1 },
  // last week — must NOT be counted into "diese Woche"
  { goal_id: "week-part", day: "2026-11-02", amount: 2 },
  // this month but before this week (month view counts it, week view must not)
  { goal_id: "month-tree", day: "2026-11-03", amount: 1 },
];

const out = buildGoalOverview(goals, facts, evidence, TODAY);
const all = [...out.today, ...out.week, ...out.month];
const ids = all.map((g) => g.id);

console.log("-- 1. the stair --");

check(
  "1a. a day streak kept today is a TODAY goal, ticked",
  out.today.some((g) => g.id === "day-kept" && g.done && g.label === "🔥 12" && g.meta === "heute erledigt"),
  JSON.stringify(out.today.find((g) => g.id === "day-kept"))
);

check(
  "1b. a day streak alive but not kept today is still a TODAY goal, unticked",
  out.today.some((g) => g.id === "day-open" && !g.done && g.meta === "heute offen"),
  JSON.stringify(out.today.find((g) => g.id === "day-open"))
);

check(
  "1c. a weekly habit shows '1/1 diese Woche' when the week is met",
  out.week.some((g) => g.id === "week-met" && g.done && g.label === "1/1"),
  JSON.stringify(out.week.find((g) => g.id === "week-met"))
);

check(
  "1d. a weekly habit with target 3 shows THIS week only — 1/3, not 3/3",
  out.week.some((g) => g.id === "week-part" && !g.done && g.label === "1/3"),
  JSON.stringify(out.week.find((g) => g.id === "week-part"))
);

check(
  "1e. a monthly goal shows its milestone progress — 1/2 diesen Monat",
  out.month.some((g) => g.id === "month-tree" && !g.done && g.label === "1/2" && g.meta === "diesen Monat"),
  JSON.stringify(out.month.find((g) => g.id === "month-tree"))
);

console.log("\n-- 2. the rules that keep it honest --");

check(
  "2a. one goal, one bucket (a weekly goal with a monthly cadence is MONTH only)",
  ids.filter((id) => id === "both-horizons").length === 1 && out.month.some((g) => g.id === "both-horizons"),
  `appears ${ids.filter((id) => id === "both-horizons").length}x`
);

check(
  "2b. a goal whose horizon cannot be named is left OUT, never guessed",
  !ids.includes("tree-plain"),
  ids.includes("tree-plain") ? "leaked into a bucket" : "omitted"
);

check("2c. archived goals never appear", !ids.includes("archived"));

check(
  "2d. the week counts only this week's evidence (last week's 2 units are not added)",
  out.week.find((g) => g.id === "week-part")?.label === "1/3",
  `label=${out.week.find((g) => g.id === "week-part")?.label}`
);

check(
  "2e. open goals come before done ones, so the part still to do is what you read first",
  (() => {
    const w = out.week.map((g) => g.done);
    return w.indexOf(false) < w.indexOf(true) || w.every((d) => d === w[0]);
  })(),
  out.week.map((g) => `${g.title}:${g.done ? "done" : "open"}`).join(" | ")
);

console.log(
  failures.length === 0
    ? `\n${passed} passed, 0 failed`
    : `\n${passed} passed, ${failures.length} failed (FAILURES ABOVE)`
);
process.exit(failures.length === 0 ? 0 : 1);
