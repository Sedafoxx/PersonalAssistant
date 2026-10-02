// His ask, 2026-10-02: "review my chats and see what kpis make sense."
//
// So this reads the chats as EVIDENCE, not as text to admire. Three questions:
//   1. What does he actually USE the assistant for? (tool_events is the honest answer — calls that
//      really went out, not calls that were claimed.)
//   2. What does he TALK about, by theme? (his own words, keyword-counted over a fixed vocabulary, so
//      the answer is reproducible and I cannot quietly pick the themes I like)
//   3. What is the RHYTHM of use? (turns per day — a KPI that only exists if the app is used at all)
//
// Run: node --env-file=.env.local scripts/_probe-chat-themes.mjs [days]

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
  return r.ok ? r.json() : { __err: `${r.status} ${(await r.text()).slice(0, 90)}` };
};

const DAYS = Number(process.argv[2] ?? 60);
const since = new Date(Date.now() - DAYS * 86400000).toISOString();

// ── 1. WHAT HE USES IT FOR ───────────────────────────────────────────────────────────────────────
const events = await get(`tool_events?select=name,success,created_at&created_at=gte.${since}&limit=5000`);
if (events.__err) console.log("tool_events:", events.__err);
else {
  const byName = new Map();
  for (const e of events) {
    const k = e.name ?? "(unnamed)";
    const v = byName.get(k) ?? { n: 0, failed: 0 };
    v.n++;
    if (e.success === false) v.failed++;
    byName.set(k, v);
  }
  const ranked = [...byName.entries()].sort((a, b) => b[1].n - a[1].n);
  console.log(`TOOL USE — last ${DAYS}d, ${events.length} calls, ${ranked.length} distinct tools`);
  for (const [name, v] of ranked) {
    console.log(`   ${String(v.n).padStart(4)}  ${name.padEnd(34)}${v.failed ? ` ${v.failed} FAILED` : ""}`);
  }
}

// ── 2. WHAT HE TALKS ABOUT ────────────────────────────────────────────────────────────────────────
const msgs = await get(
  `chat_messages?select=role,content,created_at&role=eq.user&created_at=gte.${since}&order=created_at.desc&limit=1500`
);
if (msgs.__err) console.log("\nchat_messages:", msgs.__err);
else {
  const VOCAB = {
    "Sport/body": /\b(sport|workout|training|tennis|gym|laufen|joggen|kraft|muskel|bewegung)\b/i,
    "Lesen/Bücher": /\b(lese|lesen|buch|seite|kapitel|audiobook|hörbuch)\b/i,
    "Essen/Vorräte": /\b(essen|koch|rezept|vorrat|kühlschrank|einkauf|tofu|linsen|kichererbsen|mahlzeit|ernähr)\b/i,
    "Schlaf/Energie": /\b(schlaf|müde|energie|erschöpft|ausgeschlafen|früh aufgestanden)\b/i,
    "Arbeit/Karriere": /\b(arbeit|job|gehalt|karriere|vtu|comos|führung|leadership|entscheider|meeting|chef|kollege)\b/i,
    "Beziehung/Theresa": /\b(theresa|freundin|beziehung|partnerin)\b/i,
    "Familie/Freunde": /\b(freunde|familie|mama|papa|bruder|schwester|geburtstag|treffen)\b/i,
    "Musik/Kreativ": /\b(musik|song|daw|ableton|aufnehmen|mix|band|text schreiben)\b/i,
    "Fokus/Prokrastination": /\b(fokus|ablenk|prokrastin|aufschieb|konzentr|disziplin|anfangen|keine lust)\b/i,
    "Stimmung/Reflexion": /\b(reflexion|stimmung|gefühl|mood|tag war|wie geht es mir|dankbar)\b/i,
    "App/Bug/Wunsch": /\b(app|bug|funktioniert nicht|feature|idee|bauen|button|stats|memory)\b/i,
    "Planung/Zeit": /\b(plan|kalender|termin|heute|morgen|woche|deadline|fällig|zeit)\b/i,
    "Geld/Finanzen": /\b(geld|finanz|budget|sparen|kosten|miete|rechnung|€|euro)\b/i,
  };
  const counts = Object.fromEntries(Object.keys(VOCAB).map((k) => [k, 0]));
  for (const m of msgs) {
    const c = m.content ?? "";
    for (const [k, re] of Object.entries(VOCAB)) if (re.test(c)) counts[k]++;
  }
  console.log(`\nTHEMES — ${msgs.length} of his own messages in the last ${DAYS}d (keyword-counted)`);
  for (const [k, n] of Object.entries(counts).sort((a, b) => b[1] - a[1])) {
    const pct = msgs.length ? Math.round((n / msgs.length) * 100) : 0;
    console.log(`   ${String(n).padStart(4)} (${String(pct).padStart(2)}%)  ${k}`);
  }

  // ── 3. RHYTHM OF USE ─────────────────────────────────────────────────────────────────────────────
  const perDay = new Map();
  for (const m of msgs) {
    const d = (m.created_at ?? "").slice(0, 10);
    perDay.set(d, (perDay.get(d) ?? 0) + 1);
  }
  const daysUsed = perDay.size;
  const avg = msgs.length / Math.max(1, daysUsed);
  console.log(`\nRHYTHM — ${daysUsed} distinct days with a message in ${DAYS}d, avg ${avg.toFixed(1)} msg/day used`);
  const recent = [...perDay.entries()].sort().slice(-14);
  console.log("   " + recent.map(([d, n]) => `${d.slice(5)}:${n}`).join("  "));

  console.log(`\nHIS MOST RECENT ASK (last 12 of his messages, truncated — the raw signal):`);
  for (const m of msgs.slice(0, 12)) {
    console.log(`   [${(m.created_at ?? "").slice(0, 16)}] ${(m.content ?? "").replace(/\s+/g, " ").slice(0, 150)}`);
  }
}
