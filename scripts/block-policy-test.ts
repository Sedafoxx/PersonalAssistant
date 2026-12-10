// "APPS UNTIL DONE" — the decision, tested. Pure: no database, no clock, no network.
//
// Why this file exists at all: his note (2026-10-05) asks for apps locked to completed todos, with the
// goal "sofort merken, keine Verhandlungsmöglichkeit". The part that can be WRONG in a way he would feel is
// the decision — is today satisfied or not, and which task would be the smallest honest ask. The part that
// touches the phone (blocking the app) is not testable here and is not claimed to be.
//
// Run: npm run block:test   (= node --import tsx scripts/block-policy-test.ts)

import { readFileSync } from "node:fs";
import { blockState, blockLine, parseRule, type DayCounts } from "../src/lib/block-policy";
import type { Item } from "../src/lib/db";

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

/** A complete Item, so the test objects are checked rather than cast into shape. */
function task(over: Partial<Item>): Item {
  return {
    id: Math.random().toString(36).slice(2),
    type: "todo",
    title: "task",
    content: null,
    priority: 3,
    status: "active",
    tags: [],
    due_date: null,
    notification_time: null,
    xp_awarded: 0,
    planned_for: null,
    planned_time: null,
    planned_week: null,
    day_order: 0,
    required: true,
    goal_id: null,
    milestone_id: null,
    resolved_at: null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    ...over,
  };
}

const counts = (over: Partial<DayCounts>): DayCounts => ({
  total: 3,
  done: 0,
  open: 3,
  requiredOpen: 3,
  ...over,
});

// ---- the required rule (the default) -----------------------------------------
const blocked = blockState(
  {
    today: [task({ title: "Wohnung aufräumen", priority: 2 }), task({ title: "Müll", priority: 1 })],
    counts: counts({ requiredOpen: 2 }),
  },
  "required"
);
check(
  "1. two required tasks open → BLOCKED, and the reason names the ask",
  blocked.blocked && blocked.reason.includes("2 required tasks") && blocked.nextTask === "Müll",
  `${blockLine(blocked)}`
);

const free = blockState(
  {
    today: [task({ title: "Eine Seite lesen", required: false })],
    counts: counts({ total: 3, done: 3, open: 1, requiredOpen: 0 }),
  },
  "required"
);
check(
  "2. no required task left → FREE, even while optional ones are open",
  !free.blocked && free.requiredOpen === 0,
  blockLine(free)
);

// ---- the progress rule (his example: "bis eine Aufgabe abgehakt ist") ---------
const nothingDone = blockState(
  { today: [task({ title: "Morgensport" })], counts: counts({ done: 0, requiredOpen: 0 }) },
  "progress"
);
check(
  "3. progress rule with nothing done → BLOCKED (a task must be ticked first)",
  nothingDone.blocked && nothingDone.reason.includes("nothing done yet"),
  blockLine(nothingDone)
);

const oneDone = blockState(
  { today: [task({ title: "Morgensport", status: "done" })], counts: counts({ done: 1, requiredOpen: 0 }) },
  "progress"
);
check(
  "4. one task ticked → FREE under the progress rule",
  !oneDone.blocked,
  blockLine(oneDone)
);

// ---- the ask, chosen the way the day is ordered -------------------------------
const ranked = blockState(
  {
    today: [
      task({ title: "später", priority: 2, planned_time: "18:00" }),
      task({ title: "früher", priority: 2, planned_time: "08:00" }),
      task({ title: "egal", priority: 4 }),
      task({ title: "optional", priority: 1, required: false }),
    ],
    counts: counts({ requiredOpen: 3 }),
  },
  "required"
);
check(
  "5. the named task is required, then priority, then the planned time ('optional' is not offered)",
  ranked.nextTask === "früher",
  `next=${ranked.nextTask}`
);

// ---- a phone may not unlock itself -------------------------------------------
check(
  "6. an unknown or empty rule falls back to the default, never to 'free'",
  parseRule(null) === "required" &&
    parseRule("") === "required" &&
    parseRule("off") === "required" &&
    parseRule("progress") === "progress",
  `${parseRule("off")}, ${parseRule("progress")}`
);

// ---- the word the automation reads -------------------------------------------
check(
  "7. the line starts with one word (BLOCKED / FREE) and then the reason",
  blockLine(blocked).startsWith("BLOCKED ") && blockLine(oneDone).startsWith("FREE "),
  blockLine(blocked).slice(0, 40)
);

// ---- the endpoint is not open -------------------------------------------------
// A dependency-free endpoint that answers about his day must never be public, and the check is here
// because the failure would be silent: the same gate the todos endpoint uses.
const route = readFileSync("src/app/api/widget/block/route.ts", "utf8");
check(
  "8. the endpoint refuses without WIDGET_TOKEN (same gate as /api/widget/todos)",
  /process\.env\.WIDGET_TOKEN/.test(route) && /401/.test(route) && /unauthorized/.test(route),
  route.includes("WIDGET_TOKEN") ? "gated" : "NOT GATED"
);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
