// His idea, from 2026-10-02: "Stats sind noch kein KPI-Board — sie messen Tätigkeit (Streaks, XP), nicht
// Ergebnis. Als 'Firma' brauche ich Zahlen, die ich steuere: Execution-Rate: geplante vs. erledigte
// Blöcke pro Tag ... Wochen-Kennzahl: Ziele mit echter Evidenz diese Woche (aktuell 4/9)".
//
// Before proposing a KPI board, this asks the only question that matters: is the data already there?
// Run: node --env-file=.env.local scripts/_probe-kpis.mjs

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
const H = { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}` };
const REST = `${env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1`;

const get = async (path) => {
  const res = await fetch(`${REST}/${path}`, { headers: H });
  if (!res.ok) return { err: `${res.status} ${(await res.text()).slice(0, 80)}` };
  return res.json();
};

const day = (delta = 0) => new Date(Date.now() + delta * 86400000).toISOString().slice(0, 10);
const days = Array.from({ length: 7 }, (_, i) => day(-6 + i));

// 1. EXECUTION RATE — what he planned vs what he finished, per day. Items carry the plan (planned_for)
//    and the outcome (status), so this is a GROUP BY he already collects without anyone looking at it.
const items = await get(
  `items?select=planned_for,status,required,type&type=eq.todo&planned_for=gte.${days[0]}&planned_for=lte.${days[6]}&limit=2000`
);
if (items.err) console.log("items:", items.err);
else {
  console.log("EXECUTION RATE (planned vs finished, per day)");
  for (const d of days) {
    const on = items.filter((i) => i.planned_for === d);
    const done = on.filter((i) => i.status === "done");
    const req = on.filter((i) => i.required);
    const reqDone = req.filter((i) => i.status === "done");
    const pct = on.length ? Math.round((done.length / on.length) * 100) : 0;
    console.log(
      `   ${d}  ${String(done.length).padStart(2)}/${String(on.length).padEnd(2)} (${String(pct).padStart(3)}%)` +
        `   needed ${reqDone.length}/${req.length}`
    );
  }
}

// 2. GOALS WITH REAL EVIDENCE THIS WEEK vs active goals — his own weekly number.
const goals = await get("goals?select=id,title,kind,status&status=eq.active");
const week = await get(`goal_evidence?select=goal_id,day,source,amount&day=gte.${days[0]}`);
if (!goals.err && !week.err) {
  const withEvidence = new Set(week.map((e) => e.goal_id));
  console.log(`\nGOALS WITH EVIDENCE THIS WEEK   ${withEvidence.size}/${goals.length}`);
  for (const g of goals) {
    const mine = week.filter((e) => e.goal_id === g.id);
    const sources = [...new Set(mine.map((e) => e.source))];
    console.log(
      `   ${withEvidence.has(g.id) ? "YES" : "no "}  ${g.title.slice(0, 42).padEnd(42)} ${g.kind}` +
        `${mine.length ? `  ${mine.length}d (${sources.join(",")})` : "  nothing this week"}`
    );
  }
}

// 3. DEADLINES already in the data (milestones + due dates), which is the seed of a funnel per goal.
const milestones = await get(
  "goal_milestones?select=title,target_date,done,goal_id&done=is.false&target_date=not.is.null&order=target_date.asc&limit=20"
);
if (!milestones.err) {
  console.log(`\nOPEN MILESTONES WITH A DATE     ${milestones.length}`);
  for (const m of milestones.slice(0, 8)) {
    const goal = goals.find?.((g) => g.id === m.goal_id)?.title ?? "";
    const late = m.target_date < day(0);
    console.log(`   ${late ? "OVERDUE" : "due    "} ${m.target_date}  ${m.title.slice(0, 34).padEnd(34)} ${goal.slice(0, 24)}`);
  }
}

// 4. What Stats shows today, for contrast — activity, not outcome.
const [streaks, xp] = await Promise.all([get("goal_evidence?select=id&limit=1"), get("items?select=xp_awarded&limit=1")]);
console.log(
  `\nTHE CONTRAST: the Stats tab counts ACTIVITY (habit days, ${xp.err ? "xp" : "xp"}); nothing in the app\n` +
    `today answers "did the week move the things I said mattered?" for a single goal.${streaks.err ? "" : ""}`
);
