// THE BUG HE REPORTED TWICE TODAY, in data: "Es gibt Müll entsorgen als To-Do, aber es war nicht in meinem
// Today Tab." (08:16 local) — and the idea he had me write down says the cause is planned_for = null on
// todos that were given a due date yesterday for today.
//
// So: which items have a due date today or in the past, what is their planned_for, and would the Today tab
// (which reads planned_for) see them at all? Prints the raw rows, so the claim can be checked instead of
// believed.
//
// Run: node --env-file=.env.local scripts/_probe-due-today.mjs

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
const get = async (p) => {
  const r = await fetch(`${REST}/${p}`, { headers: H });
  return r.ok ? r.json() : { __err: `${p.split("?")[0]} → ${r.status} ${(await r.text()).slice(0, 90)}` };
};

const today = new Date(Date.now() + 2 * 3600_000).toISOString().slice(0, 10); // his local day
console.log(`his local today: ${today}\n`);

const rows = await get(
  `items?select=id,type,title,status,due_date,planned_for,priority,created_at&type=eq.todo&due_date=not.is.null&status=in.(active,todo,planned,open)&order=due_date.asc&limit=200`
);
if (rows.__err) {
  console.log("items:", rows.__err);
  process.exit(0);
}

const day = (v) => (v ?? "").slice(0, 10);
const dueTodayOrLate = rows.filter((r) => day(r.due_date) <= today);
console.log(`open todos with a due date: ${rows.length}, of which due today or overdue: ${dueTodayOrLate.length}\n`);
// RAW values, not sliced: the safety net compares due_date to "YYYY-MM-DD" with <=, and if the column
// holds a timestamp ("2026-10-03T00:00:00+00:00") then that string comparison is FALSE for its own day —
// the row would be invisible in every list, which is exactly what he described.
console.log("  due_date (raw)                   planned_for (raw)              title");
for (const r of dueTodayOrLate) {
  console.log(
    `  ${String(r.due_date).padEnd(32)} ${String(r.planned_for ?? "null").padEnd(30)} ${(r.title ?? "").slice(0, 40)}`
  );
}
const timestamped = dueTodayOrLate.filter((r) => String(r.due_date).length > 10);
console.log(
  `\n${timestamped.length} of ${dueTodayOrLate.length} carry a TIMESTAMP rather than a plain date.` +
    `\nFor those, \`due_date <= "${today}"\` is false as a string, so the safety net in getDay() cannot see` +
    `\nthem: not in "today" (no plan), not in "due" (failed the compare). Invisible in the whole tab.`
);

const invisible = dueTodayOrLate.filter((r) => !day(r.planned_for));
console.log(
  `\n${invisible.length} of ${dueTodayOrLate.length} due-today-or-late todos have planned_for = null.\n` +
    `If the Today tab reads planned_for for its "planned" list and due_date only for a separate overdue\n` +
    `corner, these are exactly the rows that vanish from the place he looks.`
);

// And the reverse question: what does the Today tab actually read? Planned_for = today:
const planned = await get(
  `items?select=title,status,due_date&type=eq.todo&planned_for=eq.${today}&limit=100`
);
if (Array.isArray(planned)) {
  console.log(`\nplanned_for = today: ${planned.length} rows`);
  for (const p of planned) console.log(`   ${p.status.padEnd(8)} due=${day(p.due_date) || "none"}  ${(p.title ?? "").slice(0, 46)}`);
}
