// IS "STATE" A USABLE KPI, OR IS MOOD DECORATION?
//
// The plan wants mood/energy as the one family that says whether the rest is working. That only holds if
// the numbers vary. If every entry is a 4, a mood chart is furniture — and the honest response is to build
// a better instrument, not to plot a flat line and call it wellbeing.
//
// So this measures, over the last 60 days: how often a reflection was actually written, and what the mood
// values look like (distinct values, spread, share of a single value). Column names are discovered rather
// than assumed, so this cannot silently read the wrong key.
//
// Run: node --env-file=.env.local scripts/_probe-state-signal.mjs [days]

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
  return r.ok ? r.json() : { __err: `${p.split("?")[0]} → ${r.status} ${(await r.text()).slice(0, 60)}` };
};

const DAYS = Number(process.argv[2] ?? 60);
const since = new Date(Date.now() - DAYS * 86400000).toISOString().slice(0, 10);

const one = await get("daily_reflections?select=*&limit=1");
if (one.__err || !Array.isArray(one)) {
  console.log("daily_reflections:", JSON.stringify(one).slice(0, 200));
  process.exit(0);
}
const keys = Object.keys(one[0] ?? {});
console.log(`daily_reflections columns: ${keys.join(", ")}\n`);

const moodKey = keys.find((k) => /mood/i.test(k));
const rows = await get(`daily_reflections?select=*&limit=400`);
const all = Array.isArray(rows) ? rows : [];
const recent = all.filter((r) => (r.day ?? r.created_at ?? "").slice(0, 10) >= since);
console.log(`reflections in the last ${DAYS}d: ${recent.length}` + `  (${recent.length ? ((recent.length / DAYS) * 100).toFixed(0) : 0}% of days)`);

// MOOD DOES NOT LIVE IN daily_reflections — it lives in coach_checkins (kind = morning|evening), which is
// what getMoodHistory reads and what the Stats window's mood line plots. So the instrument question is
// really: is that table still being written?
const ci = await get(`coach_checkins?select=day,kind,mood,energy,focus&limit=500`);
if (Array.isArray(ci)) {
  const recentCi = ci.filter((r) => (r.day ?? "") >= since);
  const withMood = recentCi.filter((r) => r.mood != null);
  const withEnergy = recentCi.filter((r) => r.energy != null);
  const byKind = {};
  for (const r of recentCi) byKind[r.kind] = (byKind[r.kind] ?? 0) + 1;
  const tally = {};
  for (const r of withMood) tally[r.mood] = (tally[r.mood] ?? 0) + 1;
  console.log(`\ncoach_checkins in the last ${DAYS}d: ${recentCi.length}  ${JSON.stringify(byKind)}`);
  console.log(`   with a mood value: ${withMood.length}   with energy: ${withEnergy.length}`);
  console.log(`   mood distribution: ${JSON.stringify(tally)}`);
  const vals = withMood.map((r) => Number(r.mood));
  const distinct = Object.keys(tally).length;
  const top = Object.entries(tally).sort((a, b) => b[1] - a[1])[0];
  console.log(
    `   VERDICT: ${
      vals.length < 8
        ? "TOO LITTLE DATA — the mood line is drawn from a table almost nobody writes"
        : distinct <= 2 || (top && top[1] / vals.length > 0.7)
          ? "DECORATION — one value dominates"
          : "USABLE — the values move"
    }`
  );
} else {
  console.log("\ncoach_checkins:", JSON.stringify(ci).slice(0, 140));
}

if (!moodKey) {
  console.log("\ndaily_reflections has no mood column — the reflection and the state reading are separate things");
} else {
  const vals = recent.map((r) => r[moodKey]).filter((v) => v != null).map(Number);
  const tally = {};
  for (const v of vals) tally[v] = (tally[v] ?? 0) + 1;
  const distinct = Object.keys(tally).length;
  const top = Object.entries(tally).sort((a, b) => b[1] - a[1])[0];
  console.log(`mood column: ${moodKey}`);
  console.log(`   values present: ${vals.length} of ${recent.length} reflections`);
  console.log(`   distinct values: ${distinct}  ${JSON.stringify(tally)}`);
  if (top && vals.length) {
    console.log(`   most common: ${top[0]} — ${((top[1] / vals.length) * 100).toFixed(0)}% of all readings`);
  }
  console.log(
    `   VERDICT: ${
      distinct <= 2 || (top && top[1] / Math.max(1, vals.length) > 0.7)
        ? "DECORATION — one value dominates; a chart of this says nothing"
        : "USABLE — the values actually move"
    }`
  );
}

// A guardrail leaves a trail of drift: intentions with dates that passed. The doctor todo is the case in
// point — health looks perfect in the habit counts while it sits overdue.
const late = await get(`items?select=title,due_date,status&due_date=not.is.null&status=neq.done&order=due_date.asc&limit=50`);
if (Array.isArray(late)) {
  const today = new Date().toISOString().slice(0, 10);
  const past = late.filter((i) => i.due_date.slice(0, 10) < today);
  console.log(`\nopen items with a passed due date: ${past.length}`);
  for (const i of past.slice(0, 8)) {
    const age = Math.round((Date.now() - new Date(i.due_date).getTime()) / 86400000);
    console.log(`   ${String(age).padStart(3)}d late  ${(i.title ?? "").slice(0, 58)}`);
  }
}
