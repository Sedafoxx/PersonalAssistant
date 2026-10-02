// CONTENT FROM THE CHATS — not from a productivity blog.
//
// His instruction, 2026-10-02: "the content shall be retrieved from the chats and you can also ask
// questions here or have Nova ask me questions".
//
// So: for each life dimension, count the phrases HE actually uses, and keep two short quotes as
// evidence. A candidate KPI is only worth proposing if it shows up often enough to be part of his
// week — and the *complaints* are the important half, because a complaint is a missing guardrail
// ("ich bin müde" 14 times is a sleep floor that does not exist yet).
//
// Money is deliberately absent: he has not decided about it yet.
//
// Run: node --env-file=.env.local scripts/_probe-kpi-candidates.mjs [days]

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
const DAYS = Number(process.argv[2] ?? 90);
const since = new Date(Date.now() - DAYS * 86400000).toISOString();
const res = await fetch(
  `${REST}/chat_messages?select=content,created_at&role=eq.user&created_at=gte.${since}&limit=4000`,
  { headers: H }
);
const msgs = res.ok ? await res.json() : [];
if (!res.ok) {
  console.log("chat_messages:", res.status);
  process.exit(1);
}
console.log(`${msgs.length} of his messages in ${DAYS}d\n`);

const snippet = (s) => s.replace(/\s+/g, " ").slice(0, 78);

/** A candidate: what he says, how often, and on how many DISTINCT days (so a single long rant ≠ a pattern). */
function scan(re) {
  const hits = [];
  const days = new Set();
  for (const m of msgs) {
    const c = m.content ?? "";
    const found = c.match(re);
    if (found) {
      hits.push({ text: c, hit: found[0] });
      days.add((m.created_at ?? "").slice(0, 10));
    }
  }
  return { n: hits.length, days: days.size, quotes: hits.slice(0, 2) };
}

const DIMENSIONS = {
  "GESUNDHEIT": {
    "Schlaf (Guardrail)": /\b(schlaf\w*|geschlafen|müde|ausgeschlafen)\b/i,
    "Energie/Tagesform (State)": /\b(energie\w*|erschöpft|kaputt|platt|fit|ausgeruht)\b/i,
    "Krankheit (Guardrail)": /\b(krank|erkältet|fieber|schmerzen|halsschmerzen)\b/i,
    "Bewegung (Throughput)": /\b(sport\w*|training\w*|tennis|gym|laufen|joggen|spazier\w*|dehn\w*)\b/i,
    "Rücken/Körper (Guardrail)": /\b(rücken|nacken|sitz\w* zu lang|bewegung zu kurz|kreuzschmerz\w*)\b/i,
    "Essen/Ernährung (Throughput)": /\b(gesund gegessen|geschlemmt|fast food|pizza|zucker|süß\w*|mahlzeit\w*)\b/i,
  },
  "BEZIEHUNG & FREUNDE": {
    "Theresa-Zeit (Throughput)": /\b(theresa|freundin|mit ihr|wir haben)\b/i,
    "Treffen/Versprechen (Outcome)": /\b(treffen|besuchen|besucht|verabredet|eingeladen|zu besuch)\b/i,
    "Reibung/Streit (Guardrail)": /\b(streit\w*|konflikt|schwierig mit|tut mir leid|entschuldig\w*)\b/i,
    "Familie (Throughput)": /\b(mama|papa|familie|bruder|schwester|eltern)\b/i,
    "Freunde (Guardrail)": /\b(freunde|kollegen treffen|einsam|allein zu haus)\b/i,
  },
  "ARBEIT & WIRKUNG": {
    "KI-Case zeigen (Outcome)": /\b(ai weekly|case (vorstellen|zeigen|präsentier\w*)|präsentation|vorstellen|demo)\b/i,
    "Entscheider/Termine (Throughcome)": /\b(entscheider|cio|executive|leitung|management|vorstand|chef\w*|chefin)\b/i,
    "Sichtbarkeit/Anfragen (Outcome)": /\b(gekommen zu mir|kommt zu mir|gefragt|anfragen|ein?\s?g\w* .{0,12}(meeting|weekly)|verantwortung)\b/i,
    "Budget-Druck (Guardrail)": /\b(budget|kürzung|kürzen|sparen|streichen|ausgelagert|outsourc\w*)\b/i,
    "Überlastung (Guardrail)": /\b(zu viel|überlast\w*|stress\w*|keine zeit|überforder\w*)\b/i,
    "Flow/Blockade (State)": /\b(frustrier\w*|nervt|angekotzt|flow|spaß bei der arbeit)\b/i,
  },
  "PROJEKTE & KREATIVITÄT": {
    "Musik/Producing (Throughput)": /\b(song|musik|daw|ableton|aufnehmen|mix|produc\w*|beat)\b/i,
    "App-Bau (Throughput)": /\b(app|feature|bauen|coden|coding session)\b/i,
    "Etwas fertiggestellt (Outcome)": /\b(fertig|geschafft|veröffentlich\w*|release|launch|publish\w*)\b/i,
  },
  "ZUHAUSE": {
    "Ordnung (Guardrail)": /\b(aufgeräumt|putzen|saug\w*|wäsche|chaos|müll)\b/i,
    "Reparatur (Outcome)": /\b(repar\w*|kaputt|montier\w*|installier\w*|handwerker)\b/i,
    "Besorgungen (Throughput)": /\b(einkauf\w*|bestell\w*|vorrat\w*|kühlschrank|geschäfte)\b/i,
  },
  "WACHSTUM & LERNEN": {
    "Lesen (Throughput)": /\b(lesen|gelesen|buch|seite\w*|kapitel|hörbuch)\b/i,
    "Lernen/Kurs (Throughput)": /\b(kurs|lernen|gelernt|tutorial|dokumentation|weiterbildung)\b/i,
    "Reflexion (State)": /\b(reflexion|reflektier\w*|abend\w*|rückblick|journal)\b/i,
  },
  "STATE (cross-cutting)": {
    "Guter Tag / Stimmung (State)": /\b(guter tag|schöner tag|zufrieden|glücklich|stolz|spaß gehabt)\b/i,
    "Schlechter Tag / Stimmung (State)": /\b(schlechter tag|mies|deprimiert|traurig|schwerer tag|genervt)\b/i,
    "Überforderung gesamt (Guardrail)": /\b(überfordert|überwältigt|zu viele baustellen|keinen plan mehr)\b/i,
  },
};

for (const [dim, cands] of Object.entries(DIMENSIONS)) {
  console.log(`\n=== ${dim}`);
  const rows = Object.entries(cands).map(([label, re]) => ({ label, ...scan(re) }));
  for (const r of rows.sort((a, b) => b.n - a.n)) {
    if (!r.n) {
      console.log(`   —      ${r.label}  (never mentioned)`);
      continue;
    }
    console.log(`   ${String(r.n).padStart(4)}x  ${String(r.days).padStart(2)}d  ${r.label}`);
    for (const q of r.quotes) console.log(`             "${snippet(q.text)}"`);
  }
}
