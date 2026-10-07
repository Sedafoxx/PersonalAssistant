// ONE GOAL, BOTH NATURES — the rule, pinned without a database.
//
// His own gap list (2026-09-22, marked priority): "Kein Ziel mit Meilensteinen UND Streak
// gleichzeitig … Zähler und Meilenstein in einem Ziel". `goals.kind` was a single switch
// (`tree` XOR `habit`), so a goal could be a project with steps or a streak, never both. The third
// value 'both' fixes that: the milestone tree owns `progress`, and the streak is counted beside it
// from the evidence ledger — two numbers, one column each.
//
// This file pins the RULE, in the module with no imports, so a wrong answer here cannot be blamed on
// a missed column or a stale row. Run: npm run goal:kind:test
import {
  GOAL_KINDS,
  isBothKind,
  kindHasStreak,
  kindHasTree,
  parseGoalKind,
} from "../src/lib/goal-kind";

let pass = 0;
let fail = 0;

function check(name: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (ok) pass++;
  else fail++;
}

function main(): void {
  console.log("One goal, both natures.\n");

  check(
    "1. a plain streak keeps a streak; a tree does not",
    kindHasStreak("habit") && !kindHasStreak("tree"),
    `habit=${kindHasStreak("habit")}, tree=${kindHasStreak("tree")}`
  );

  check(
    "2. a tree owns its number; a plain streak does not",
    kindHasTree("tree") && !kindHasTree("habit"),
    `tree=${kindHasTree("tree")}, habit=${kindHasTree("habit")}`
  );

  // THE WHOLE POINT: 'both' is the one kind that answers YES to both questions at once.
  check(
    "3. 'both' keeps a streak AND owns its number through a tree — his 'Punkt 2'",
    kindHasStreak("both") && kindHasTree("both") && isBothKind("both"),
    `streak=${kindHasStreak("both")}, tree=${kindHasTree("both")}`
  );

  check(
    "4. only 'both' is both at once",
    !isBothKind("habit") && !isBothKind("tree")
  );

  // A typo must never pick the wrong reader: an unknown kind keeps no streak, so a stray value cannot
  // make the evidence ledger write over a number a milestone tree owns.
  check(
    "5. null, undefined and a typo are not a streak",
    !kindHasStreak(null) && !kindHasStreak(undefined) && !kindHasStreak("habt") && !kindHasTree("bothh"),
    `null=${kindHasStreak(null)}, "habt"=${kindHasStreak("habt")}`
  );

  check(
    "6. parseGoalKind accepts the three real kinds and falls back to 'tree' on anything else",
    parseGoalKind("both") === "both" &&
      parseGoalKind("habit") === "habit" &&
      parseGoalKind("tree") === "tree" &&
      parseGoalKind("nonsense") === "tree" &&
      parseGoalKind(42) === "tree",
    `nonsense→${parseGoalKind("nonsense")}, 42→${parseGoalKind(42)}`
  );

  check(
    "7. GOAL_KINDS is exactly the three, so the enum and the DB check cannot drift apart silently",
    GOAL_KINDS.join(",") === "tree,habit,both",
    GOAL_KINDS.join(",")
  );

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}

main();
