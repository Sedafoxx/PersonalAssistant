// Which number is true? The board says "Gesund essen" happened on 16 days in the last 28; an earlier probe
// counted 29 rows in 30 days. One of those is wrong and it is the board's headline number, so this dumps
// the raw shape of goal_evidence: row count, distinct days, date FORMAT, and the newest rows.
//
// Run: node --env-file=.env.local scripts/_probe-evidence-shape.mjs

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

const res = await fetch(`${REST}/goal_evidence?select=goal_id,day,source,amount&order=day.desc&limit=5000`, {
  headers: H,
});
const rows = res.ok ? await res.json() : [];
console.log(`${rows.length} rows total\n`);
console.log("newest 5 rows, verbatim:");
for (const r of rows.slice(0, 5)) console.log(`   day=${JSON.stringify(r.day)}  amount=${r.amount}  source=${r.source}`);

const today = new Date().toISOString().slice(0, 10);
const from28 = new Date(Date.now() - 27 * 86400000).toISOString().slice(0, 10);
console.log(`\nwindow the board uses: ${from28} .. ${today}`);

const byGoal = new Map();
for (const r of rows) {
  const e = byGoal.get(r.goal_id) ?? { rows: 0, inWindowRows: 0, days: new Set(), daysInWindow: new Set() };
  e.rows++;
  e.days.add(r.day);
  if (r.day >= from28 && r.day <= today) {
    e.inWindowRows++;
    e.daysInWindow.add(r.day);
  }
  byGoal.set(r.goal_id, e);
}
console.log("\nper goal:");
for (const [goal, e] of byGoal) {
  console.log(
    `   ${goal}  ${e.rows} rows / ${e.days.size} distinct days   |   in window: ${e.inWindowRows} rows / ${e.daysInWindow.size} distinct days`
  );
}
console.log(
  "\nIf 'distinct days in window' is much lower than the row count, the board is right and my earlier probe\n" +
    "was counting rows while calling them days. If they are equal, the board's filter is broken."
);
