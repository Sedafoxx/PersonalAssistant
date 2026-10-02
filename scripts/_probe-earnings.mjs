// How much achievement does he actually produce? The rewards economy has to be sized to THIS, or
// the first item is unaffordable and the gold one is unreachable forever.
// Run: node --env-file=.env.local scripts/_probe-earnings.mjs

import { readFileSync } from "fs";

const env = Object.fromEntries(
  readFileSync(".env.local", "utf8")
    .split(/\r?\n/)
    .filter((l) => l && !l.startsWith("#") && l.includes("="))
    .map((l) => {
      const i = l.indexOf("=");
      return [l.slice(0, i).trim(), l.slice(i + 1).trim()];
    })
);

const url = env.NEXT_PUBLIC_SUPABASE_URL;
const key = env.SUPABASE_SERVICE_ROLE_KEY;
const headers = { apikey: key, Authorization: `Bearer ${key}`, Prefer: "count=exact" };

/** Exact row count for a PostgREST filter (the count comes back in content-range). */
async function count(table, filter = "", head = "") {
  const res = await fetch(`${url}/rest/v1/${table}?select=id${filter}${head}`, {
    method: "HEAD",
    headers,
  });
  const range = res.headers.get("content-range") || "";
  return Number(range.split("/")[1] || 0);
}

const done = await count("items", "&status=eq.done");
const doneWeek = await count("items", `&status=eq.done&updated_at=gte.${iso(-7)}`);
const doneToday = await count("items", `&status=eq.done&updated_at=gte.${iso(-1)}`);
const milestones = await count("goal_milestones", "&done=is.true");
const milestonesWeek = await count("goal_milestones", `&done=is.true&done_at=gte.${iso(-7)}`);
const evidence = await count("goal_evidence");
const evidenceWeek = await count("goal_evidence", `&day=gte.${day(-7)}`);
const evidenceToday = await count("goal_evidence", `&day=eq.${day(0)}`);
// GoalStatus is "active" | "done" | "archived" — NOT "completed". The first version of this probe
// filtered on a value that does not exist and cheerfully reported 0, which is exactly the kind of
// confidently wrong number that would have mispriced the whole shop.
const goalsDone = await count("goals", "&status=eq.done");
const goalsActive = await count("goals", "&status=eq.active");
const evidenceWithId = await fetch(`${url}/rest/v1/goal_evidence?select=id&limit=1`, { headers }).then((r) => r.json());
console.log(`  goal_evidence has ids        ${Array.isArray(evidenceWithId) && evidenceWithId[0]?.id ? "yes" : "NO"}`);

function iso(days) {
  return new Date(Date.now() + days * 86400000).toISOString();
}
function day(days) {
  return new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
}

console.log("HIS ACTUAL VOLUME");
console.log(`  tasks finished, all time      ${done}`);
console.log(`  tasks finished, last 7 days   ${doneWeek}`);
console.log(`  tasks finished, last 24h      ${doneToday}`);
console.log(`  milestones done, all time     ${milestones}`);
console.log(`  milestones done, last 7 days  ${milestonesWeek}`);
console.log(`  habit days, all time          ${evidence}`);
console.log(`  habit days, last 7 days       ${evidenceWeek}`);
console.log(`  habit days, today             ${evidenceToday}`);
console.log(`  goals completed               ${goalsDone}`);
console.log(`  goals active                  ${goalsActive}`);

// The three candidate prices for one coin, so the shop can be priced from real numbers.
for (const [name, perTask, perMilestone, perHabitDay, perGoal] of [
  ["cheap", 10, 100, 25, 500],
  ["rich", 5, 50, 10, 250],
]) {
  const week = doneWeek * perTask + milestonesWeek * perMilestone + evidenceWeek * perHabitDay;
  const backlog = done * perTask + milestones * perMilestone + evidence * perHabitDay + goalsDone * perGoal;
  console.log(
    `\n  ${name} rates (task ${perTask}, milestone ${perMilestone}, habit day ${perHabitDay}, goal ${perGoal})` +
      `\n    one week  ~${week} coins` +
      `\n    backlog   ~${backlog} coins (what he would be handed on day one)`
  );
}
