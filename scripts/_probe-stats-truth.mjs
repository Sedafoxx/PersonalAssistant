// What can a KPI board actually READ today? Written before proposing one, because the proposal has to
// be about this data — not about the KPIs a productivity blog likes.
//
// His words, 2026-10-02 18:27: "Okay, denken wir mal meine Meilensteine durch in meinem Job. Ich meine,
// oder meine KPIs oder so. Was schlägst du vor?"  and 18:50: "ich will die KPIs vom department executive
// und ich will mit ihm reden wie ich das erreichen kann was er sich erwünscht".
//
// Run: node --env-file=.env.local scripts/_probe-stats-truth.mjs [days]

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
  if (r.ok) return r.json();
  return { __err: `${p.split("?")[0]} → ${r.status} ${(await r.text()).slice(0, 70)}` };
};
const DAYS = Number(process.argv[2] ?? 30);
const since = new Date(Date.now() - DAYS * 86400000).toISOString();
const today = new Date().toISOString().slice(0, 10);

// ── A. WHAT HE USES THE ASSISTANT FOR (real calls, not claimed ones) ──────────────────────────────
const ev = await get(`tool_events?select=name,ok,created_at&created_at=gte.${since}&limit=5000`);
if (ev.__err) console.log("A. tool_events:", ev.__err);
else {
  const m = new Map();
  for (const e of ev) {
    const v = m.get(e.name) ?? { n: 0, bad: 0 };
    v.n++;
    if (!e.ok) v.bad++;
    m.set(e.name, v);
  }
  console.log(`A. TOOL USE — ${ev.length} real calls in ${DAYS}d, ${m.size} distinct`);
  for (const [n, v] of [...m.entries()].sort((a, b) => b[1].n - a[1].n)) {
    console.log(`     ${String(v.n).padStart(4)}  ${n.padEnd(30)}${v.bad ? `  ${v.bad} FAILED` : ""}`);
  }
}

// ── B. THE GOAL LAYER: which goals could even show a "funnel"? ────────────────────────────────────
const goals = await get("goals?select=id,title,kind,status,target,progress,created_at&status=eq.active");
const ms = await get("goal_milestones?select=goal_id,title,target_date,done,done_at&limit=500");
if (goals.__err) console.log("B. goals:", goals.__err);
else if (ms.__err) console.log("B. milestones:", ms.__err);
else {
  console.log(`\nB. GOALS AND WHAT THEY CAN BE MEASURED BY`);
  for (const g of goals) {
    const mine = ms.filter((x) => x.goal_id === g.id);
    const done = mine.filter((x) => x.done).length;
    const dated = mine.filter((x) => x.target_date).length;
    const overdue = mine.filter((x) => x.target_date && !x.done && x.target_date < today).length;
    console.log(
      `     ${g.kind.padEnd(5)} ${g.title.slice(0, 34).padEnd(34)}` +
        ` ms ${String(done).padStart(2)}/${String(mine.length).padEnd(2)}` +
        `  dated ${dated}${overdue ? `  OVERDUE ${overdue}` : ""}` +
        `  progress=${g.progress}${g.target ? `/${g.target}` : ""}`
    );
  }
  console.log(`     (${ms.length} milestones total — the funnel sources are dated milestones and due dates)`);
}

// ── C. DEADLINES: the raw material for "what is coming" ──────────────────────────────────────────
const due = await get(`items?select=title,due_date,status,type&due_date=not.is.null&order=due_date.asc&limit=200`);
if (due.__err) console.log("\nC. due dates:", due.__err);
else {
  const open = due.filter((i) => i.status !== "done" && i.status !== "cancelled");
  const late = open.filter((i) => i.due_date < today);
  console.log(`\nC. DEADLINES — ${open.length} open with a due date, ${late.length} already past it`);
  for (const i of open.slice(0, 10)) {
    console.log(`     ${i.due_date < today ? "LATE " : "due  "} ${i.due_date}  ${(i.title ?? "").slice(0, 52)}`);
  }
}

// ── D. INPUT METRICS: a habit is only a KPI if the amount is visible ("one page vs twenty") ───────
const gev = await get(`goal_evidence?select=goal_id,day,source,amount&day=gte.${since.slice(0, 10)}&limit=5000`);
if (gev.__err) console.log("\nD. evidence:", gev.__err);
else {
  console.log(`\nD. EVIDENCE LEDGER — ${gev.length} days recorded in ${DAYS}d`);
  if (goals && !goals.__err) {
    for (const g of goals.filter((x) => x.kind === "habit")) {
      const mine = gev.filter((e) => e.goal_id === g.id);
      const amounts = mine.map((e) => e.amount ?? 1);
      const sum = amounts.reduce((a, b) => a + b, 0);
      const max = amounts.length ? Math.max(...amounts) : 0;
      const srcs = [...new Set(mine.map((e) => e.source))];
      console.log(
        `     ${g.title.slice(0, 30).padEnd(30)} ${String(mine.length).padStart(2)}d` +
          `  sum ${String(sum).padStart(3)}  avg ${mine.length ? (sum / mine.length).toFixed(2) : "0"}` +
          `  max ${max}${srcs.length ? `  via ${srcs.join(",")}` : ""}`
      );
    }
  }
}

// ── E. THE RITUAL LAYER: reflection / journal volume, which nothing currently KPI-ises ────────────
for (const table of ["reflections", "journal_entries", "daily_reflections"]) {
  const r = await get(`${table}?select=id&limit=1`);
  console.log(`\nE. ${table}: ${r.__err ? r.__err : "exists"}`);
}
