// The life board's rules, asserted. No database, no clock, no his-data: summariseLifeKpis takes everything
// as arguments, so these checks are deterministic and can never write to a live table.
//
// The rules worth protecting are the ones that decide what he is told about himself:
//   · consistency is the lead number, and a dimension is judged against HIS OWN 28-day rate
//   · "no data" is its own state, never a zero (a zero reads as failure when it is only silence)
//   · work is UNDEFINED until he defines it — no invented number
//   · the app's own generated habit todos cannot inflate the planned-vs-done denominator
//   · "worst" is a trend, not a level, and points at the thing that actually went quiet
//
// Run: npm run kpis:test

import {
  summariseLifeKpis,
  isGeneratedHabitTodo,
  type EvidenceRow,
  type SummariseInput,
} from "../src/lib/kpi-rules";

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

const TODAY = "2026-10-02";

const goals = [
  { id: "g-sport", title: "Morgens Sport machen", kind: "habit" },
  { id: "g-eat", title: "Gesund essen", kind: "habit" },
  { id: "g-gym", title: "Regelmäßig Sport machen", kind: "habit" },
  { id: "g-rel", title: "In unsere Beziehung investieren", kind: "tree" },
  { id: "g-friends", title: "Zeit mit Freunden genießen", kind: "habit" },
  { id: "g-read", title: "Eine Seite lesen", kind: "habit" },
  { id: "g-projects", title: "In eigene Projekte investieren", kind: "tree" },
  { id: "g-home", title: "In mein Zuhause investieren", kind: "tree" },
  { id: "g-career", title: "Richtung Führungsrolle entwickeln", kind: "tree" },
];

/**
 * Evidence days between N and M days ago, inclusive. The earlier version of this test walked backwards
 * from today and quietly generated a 7-day history while its labels claimed 28 — which is why a "flat
 * trend" check failed with 0.2857. Making the range explicit is the whole fix.
 */
const evAgo = (goalId: string, fromAgo: number, toAgo: number): EvidenceRow[] =>
  Array.from({ length: Math.max(0, fromAgo - toAgo + 1) }, (_, i) => {
    const d = new Date(`${TODAY}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - (toAgo + i));
    return { goal_id: goalId, day: d.toISOString().slice(0, 10) };
  });

// The realistic board: sport daily for a month (perfect), eating 20 of 28 (holding), the gym goal down to
// a single day (neglected), friends 8 days three weeks ago and once this week (going quiet), reading 20.
const baseEvidence = () => [
  ...evAgo("g-sport", 27, 0),
  ...evAgo("g-eat", 19, 0),
  ...evAgo("g-gym", 27, 27),
  ...evAgo("g-friends", 27, 20),
  ...evAgo("g-friends", 0, 0),
  ...evAgo("g-read", 19, 0),
];

const input = (over: Partial<SummariseInput> = {}): SummariseInput => ({
  goals,
  evidence: baseEvidence(),
  items: [],
  milestones: [{ goal_id: "g-career", target_date: "2026-11-15", done: false }],
  today: TODAY,
  ...over,
});

console.log("LIFE BOARD — consistency, states, and the denominator\n");

const board = summariseLifeKpis(input());
const by = (id: string) => board.dimensions.find((d) => d.id === id)!;

// 1. Consistency is the lead number, taken from the dimension's STRONGEST goal, not the average.
check("health leads with 7/7 days", by("health").lead === "7/7 days", by("health").lead);
check("health is on track", by("health").state === "on-track", by("health").state);
check("a month of daily sport reads 7/7 for the week", by("health").days7 === 7 && by("health").days28 === 28, `${by("health").days7}/${by("health").days28}`);
check("a full month is a flat trend, not a rise", Math.abs(by("health").trend ?? 9) < 1e-9, String(by("health").trend));

// 2. The neglected goal stays visible inside a dimension that looks healthy — the point of band 2.
const gymRow = by("health").goals.find((g) => g.id === "g-gym")!;
check("the gym goal is still shown, at 0/7", gymRow.days7 === 0 && gymRow.days28 === 1, `${gymRow.days7}/${gymRow.days28}`);

// 3. A goal going quiet is caught by comparing this week against his own rate.
const friends = by("relationships");
check("relationships reads its best goal: 9 of 28", friends.days28 === 9, String(friends.days28));
check("1 of the last 7 against a 9/28 rate reads as slipping", friends.state === "slipping", friends.state);
check("its trend is negative", (friends.trend ?? 0) < 0, String(friends.trend));

// 4. And it is named out loud — by GOAL, not by department: "Beziehung & Freunde is slipping" is too vague
//    to act on, and a department can look alive while the habit inside it dies.
check("the quiet goal is the one called out", board.worst?.goalId === "g-friends", JSON.stringify(board.worst));
check("...and it carries its department", board.worst?.dimension === "relationships", JSON.stringify(board.worst));
check("...with the numbers that justify it", board.worst?.days7 === 1 && board.worst?.days28 === 9, JSON.stringify(board.worst));

// 5. No data is its own state — never 0%.
check("a dimension with no evidence is 'no-data'", by("home").state === "no-data", by("home").state);
check("...with an honest note", by("home").note === "no evidence recorded yet", String(by("home").note));
check("...and null-ish days rather than a fake 0/7", by("projects").days28 === 0 && by("projects").state === "no-data");

// 6. Work is undefined until he defines it, with his own reason attached.
check("work is UNDEFINED", by("work").state === "undefined", by("work").state);
check("work carries the milestone note", by("work").note === "no KPI defined yet — your next milestone", String(by("work").note));
check("the next dated milestone surfaces for work", by("work").goals.find((g) => g.id === "g-career")?.nextDate === "2026-11-15");

// 7. The denominator: generated habit todos are split out, never counted as his plans.
check("a todo titled like a habit goal is generated", isGeneratedHabitTodo("Regelmäßig Sport machen", goals));
check("a normal todo is not", !isGeneratedHabitTodo("Zahnarzt anrufen", goals));
const withItems = summariseLifeKpis(
  input({
    items: [
      { title: "Regelmäßig Sport machen", planned_for: TODAY, status: "active", type: "todo" },
      { title: "Steuer machen", planned_for: TODAY, status: "done", type: "todo" },
      { title: "Mama anrufen", planned_for: TODAY, status: "active", type: "todo" },
      { title: "zu alt fürs Fenster", planned_for: "2026-08-01", status: "done", type: "todo" },
    ],
  })
);
check("generated habit todos are excluded from 'planned by you'", withItems.execution.byYou.planned === 2, JSON.stringify(withItems.execution));
check("...and reported separately", withItems.execution.generated.planned === 1, JSON.stringify(withItems.execution));
check("the rate is then his real one (1 of 2)", withItems.execution.byYou.rate === 0.5, String(withItems.execution.byYou.rate));

// 8. A healthy week must produce NO call-out, or the board cries wolf and stops being read.
const flat = summariseLifeKpis(input({ evidence: [...evAgo("g-sport", 27, 0), ...evAgo("g-eat", 27, 0)] }));
check("a healthy week has no 'worst'", flat.worst === null, String(flat.worst));

// 9. A real regression: three weeks of daily sport, then nothing this week but today — while eating stays
//    perfect. That is the case the first version of this rule got wrong: the health DEPARTMENT stays "on
//    track" (something in it is alive), so the collapse must be caught at goal level or it is caught
//    nowhere. This test is why the call-out names a goal.
const regressed = summariseLifeKpis(
  input({
    evidence: [...evAgo("g-sport", 27, 7), ...evAgo("g-sport", 0, 0), ...evAgo("g-eat", 27, 0)],
  })
);
const rh = regressed.dimensions.find((d) => d.id === "health")!;
const rhSport = rh.goals.find((g) => g.id === "g-sport")!;
check("the collapsed goal reads as slipping", rhSport.state === "slipping", `${rhSport.state} (${rhSport.days7}/${rhSport.days28})`);
check("...while its department stays on track, because eating still is", rh.state === "on-track", rh.state);
check("and the regression is named, by goal", regressed.worst?.goalId === "g-sport", JSON.stringify(regressed.worst));
check("...under the right department", regressed.worst?.dimension === "health", JSON.stringify(regressed.worst));
check("a full month is never called a decline", rh.goals.find((g) => g.id === "g-eat")!.trend === 0);

// 10. A dimension with two goals never hides the live one behind the dead one.
const half = summariseLifeKpis(input({ evidence: [...evAgo("g-sport", 4, 0), ...evAgo("g-eat", 27, 20)] }));
check("the live goal sets the dimension, not the average", half.dimensions.find((d) => d.id === "health")!.days7 === 5, String(half.dimensions.find((d) => d.id === "health")!.days7));

// 11. Amounts: consistency decides the state (his instruction), but the SIZE of the days is shown when it
//     carries information — "Eine Seite lesen" has days of one page and one day of ten.
const withAmounts = summariseLifeKpis(
  input({
    evidence: evAgo("g-read", 12, 0).map((e, i) => ({ ...e, amount: i === 0 ? 10 : 2 })),
  })
);
const readRow = withAmounts.dimensions.find((d) => d.id === "growth")!.goals.find((g) => g.id === "g-read")!;
check("amounts sum over the month", readRow.amount28 === 10 + 2 * 12, String(readRow.amount28));
check("the best day is kept", readRow.bestDay === 10, String(readRow.bestDay));
check("days, not amounts, still decide the state", readRow.days7 === 7 && readRow.state === "on-track", `${readRow.days7}/${readRow.state}`);

// 12. Gaps: what the reflection may ask about. His invitation — "Nova can ask me to supplement missing
//     data ... i invite it" — so it must ask about the right thing and never nag about a goal he has never
//     started.
const gapBoard = summariseLifeKpis(input());
check("a kept-up goal with nothing today is a gap", gapBoard.gaps.some((g) => g.goalId === "g-gym"), JSON.stringify(gapBoard.gaps));
check("a goal that already has today is not", !gapBoard.gaps.some((g) => g.goalId === "g-sport"), JSON.stringify(gapBoard.gaps));
check("a goal with no history at all is never nagged about", !gapBoard.gaps.some((g) => g.goalId === "g-home"), JSON.stringify(gapBoard.gaps));
check("the reflection is never handed a form", gapBoard.gaps.length <= 3, String(gapBoard.gaps.length));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
