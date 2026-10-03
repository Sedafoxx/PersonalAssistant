// TODAY, in his own words: the chat turns and the records created since his local midnight.
//
// He asked (2026-10-03 14:15 local): "okay look at todays chat and todays created ideas".
//
// Local day first, because a day for him starts at 00:00 Vienna (UTC+2), not at 00:00 UTC — which is why
// the cutoff is yesterday 22:00Z and not today 00:00Z. Anything before that is yesterday's business.
//
// Run: node --env-file=.env.local scripts/_probe-today-review.mjs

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
  return { __err: `${p.split("?")[0]} → ${r.status} ${(await r.text()).slice(0, 80)}` };
};

// Local midnight in Vienna (UTC+2 in October), expressed in UTC.
const now = new Date();
const localDay = new Date(now.getTime() + 2 * 3600_000).toISOString().slice(0, 10);
const cutoff = `${new Date(`${localDay}T00:00:00Z`).getTime() - 2 * 3600_000}`;
const since = new Date(Number(cutoff)).toISOString();
console.log(`his local day: ${localDay} — everything since ${since}\n`);

const msgs = await get(
  `chat_messages?select=role,content,created_at,conversation_id&created_at=gte.${since}&order=created_at.asc&limit=400`
);
if (msgs.__err) console.log("chat_messages:", msgs.__err);
else {
  const mine = msgs.filter((m) => m.role === "user");
  console.log(`CHAT — ${msgs.length} turns, ${mine.length} of them his`);
  for (const m of msgs) {
    const t = (m.created_at ?? "").slice(11, 16);
    const text = (m.content ?? "").replace(/\s+/g, " ").trim();
    const cap = m.role === "user" ? 500 : 220;
    console.log(`\n[${t}Z ${m.role}] ${text.slice(0, cap)}${text.length > cap ? " …" : ""}`);
  }
}

// Everything created since his midnight, whatever the type — "ideas" is how he says it, but a todo, a
// milestone or a memory fact made today is just as much a thing he might want reviewed.
const items = await get(
  `items?select=type,title,content,tags,priority,status,created_at&created_at=gte.${since}&order=created_at.asc&limit=200`
);
if (items.__err) console.log("\nitems:", items.__err);
else {
  console.log(`\n\n=== ITEMS CREATED TODAY: ${items.length}`);
  for (const i of items) {
    console.log(`\n[${(i.created_at ?? "").slice(11, 16)}Z] ${i.type} · p${i.priority} · ${i.status} · ${i.title}`);
    if (i.content) console.log(`    ${(i.content ?? "").replace(/\s+/g, " ").slice(0, 300)}`);
    if (i.tags?.length) console.log(`    tags: ${i.tags.join(", ")}`);
  }
}

const milestones = await get(
  `goal_milestones?select=title,target_date,done,created_at,goal_id&created_at=gte.${since}&limit=50`
);
if (Array.isArray(milestones) && milestones.length) {
  console.log(`\n\n=== MILESTONES CREATED TODAY: ${milestones.length}`);
  for (const m of milestones) console.log(`   ${m.target_date ?? "no date"}  ${m.title}`);
}

const facts = await get(`memory_facts?select=key,value,topic,created_at&created_at=gte.${since}&limit=50`);
if (Array.isArray(facts) && facts.length) {
  console.log(`\n\n=== MEMORY FACTS WRITTEN TODAY: ${facts.length}`);
  for (const f of facts) console.log(`   ${f.topic}/${f.key}: ${(f.value ?? "").slice(0, 120)}`);
}

const checkins = await get(`coach_checkins?select=kind,day,mood,question,answer,created_at&created_at=gte.${since}&limit=50`);
if (Array.isArray(checkins) && checkins.length) {
  console.log(`\n\n=== CHECK-INS TODAY: ${checkins.length}`);
  for (const c of checkins) console.log(`   ${c.kind} mood=${c.mood ?? "-"}  ${(c.question ?? "").slice(0, 160)}`);
}
