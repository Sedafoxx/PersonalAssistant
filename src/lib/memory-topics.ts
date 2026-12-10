// ONE SUBJECT, ONE TOPIC (2026-12-05).
//
// WHY THIS EXISTS. His words: "Nova has trouble organising important information… I want the overall memory system to
// improve here." The gym conversation was the specimen, and the probe showed the cause underneath it: `getOrCreateTopic`
// took whatever title the extractor produced, so a life ended up in SEVENTY-THREE topics — Arbeit split over six
// (`Arbeit`, `Arbeit & KI`, `Arbeit & Soziales`, `Arbeit & Führung`, `Arbeit & Projekte`, `Arbeit & Social`),
// relationships over five, routines over four, day planning over six. Retrieval can only surface a few topics per
// turn, so a fact filed in `Arbeit & KI` is invisible to a question about `Arbeit` — and nothing ever merged them.
//
// The register solved the same problem for its own slots with one identity ("Kühlschrank is kuehlschrank"), and this is
// the memory-side equivalent: a CLOSED vocabulary plus an alias map, applied where topics are created. Free-form text
// still gets in — a genuinely new subject must be storable — but it is normalised, and it is REPORTED as new rather
// than silently becoming topic number 74.
//
// Everything here is pure: no database, no model. That is deliberate — the rules are the part worth testing.

/** The areas his life actually has. Kept small on purpose: a topic that holds one fact is a topic that hides it. */
export const CANONICAL_TOPICS = [
  "Arbeit",
  "Ziele",
  "Sport",
  "Gesundheit",
  "Ernährung",
  "Küche & Vorräte",
  "Routinen",
  "Beziehung",
  "Soziales",
  "Zuhause",
  "Projekte",
  "Lernen",
  "Tagesplan",
  "Reflexion",
  "Assistent",
  "Finanzen",
  "Reisen",
  "Persönliches",
] as const;

export type CanonicalTopic = (typeof CANONICAL_TOPICS)[number];

/**
 * ALIASES, IN ORDER. The first pattern that matches wins, so the specific ones come before the broad ones — "Arbeit &
 * KI" must land on Arbeit even though it also matches the "künstliche intelligenz" rule.
 */
const ALIASES: { re: RegExp; topic: CanonicalTopic }[] = [
  // Work first: it is the biggest bucket and the most fragmented.
  { re: /\b(arbeit|job|beruf|karriere|führung|fuehrung|leadership|kolleg|chefin|gehalt|sichtbarkeit)\b/i, topic: "Arbeit" },
  { re: /\b(geld|finanz|abo|vertrag|versicherung|budget|rechnung)\b/i, topic: "Finanzen" },
  { re: /\b(ziel|goals?|meilenstein|milestone|streak|vorsatz)\b/i, topic: "Ziele" },
  { re: /\b(sport|training|fitness|gym|workout|muskel|kraft|cardio|lauf|joggen|klettern)\b/i, topic: "Sport" },
  { re: /\b(gesundheit|krank|arzt|schlaf|meditation|stretch|wohlbefinden|koerper|körper)\b/i, topic: "Gesundheit" },
  { re: /\b(ernährung|ernaehrung|essen|kochen|mahlzeit|frühstück|fruehstueck|mittagessen|abendessen|diät|diaet|protein)\b/i, topic: "Ernährung" },
  { re: /\b(küche|kueche|vorrat|vorräte|vorraete|einkauf|lebensmittel|rezept|kühlschrank|kuehlschrank)\b/i, topic: "Küche & Vorräte" },
  { re: /\b(routine|routinen|gewohnheit|gewohnheiten|morgenroutine|abendroutine|ritual)\b/i, topic: "Routinen" },
  // `beziehungen?` — the plural is its own word, and "Beziehungen & Kommunikation" must not fall through to Soziales
  // just because "kommunikation" also appears (2026-12-05).
  { re: /\b(theresa|beziehung(en)?|partner|freundin|liebe|dating)\b/i, topic: "Beziehung" },
  { re: /\b(sozial|freunde|freund|familie|kontakt|person|personen|netzwerk|kommunikation|menschen)\b/i, topic: "Soziales" },
  { re: /\b(zuhause|wohnung|ausstattung|möbel|moebel|teppich|einrichtung|home|haushalt|garten)\b/i, topic: "Zuhause" },
  // PLANNING BEFORE PROJECTS: "To-Do-App" is a planning topic, not a project — the "app" rule would have claimed it
  // (2026-12-05). The specific bucket wins by coming first.
  { re: /\b(tagesplan|tagesplanung|planung|plan|aufgabe|aufgaben|todo|to-do|to-dos|to-do-app|task|backlog)\b/i, topic: "Tagesplan" },
  { re: /\b(projekt|projekte|app|feed|code|coding|spec|spezifikation|idee|ideen|tool)\b/i, topic: "Projekte" },
  { re: /\b(lesen|lektüre|lektuere|buch|bücher|buecher|lernen|kurs|studium|wissen)\b/i, topic: "Lernen" },
  { re: /\b(reflexion|journal|stimmung|dankbar|review|rückblick|rueckblick)\b/i, topic: "Reflexion" },
  { re: /\b(nova|assistent|assistant|coach|kommunikation|prompt|gedächtnis|gedaechtnis)\b/i, topic: "Assistent" },
  { re: /\b(reise|reisen|urlaub|flug|hotel|ausflug)\b/i, topic: "Reisen" },
];

/** Fold case, umlauts and punctuation so "Sotsiales", "Beziehungen" and "beziehung" are comparable. */
export function normaliseTopic(title: string): string {
  return title
    .toLowerCase()
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .replace(/[^a-z0-9&\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export interface TopicChoice {
  /** The title to store. Never empty. */
  title: string;
  /** True when an alias or the canonical list matched — i.e. the topic is part of the closed vocabulary. */
  known: boolean;
  /** The canonical bucket, when one matched. */
  canonical: CanonicalTopic | null;
}

/**
 * Where does this title belong? Exact canonical names win, then aliases, then the title is normalised and returned with
 * `known: false` so the caller can REPORT it instead of quietly growing the vocabulary.
 */
export function canonicalTopic(title: string): TopicChoice {
  const clean = title.replace(/\s+/g, " ").trim();
  if (!clean) return { title: "Persönliches", known: true, canonical: "Persönliches" };

  const exact = CANONICAL_TOPICS.find((t) => normaliseTopic(t) === normaliseTopic(clean));
  if (exact) return { title: exact, known: true, canonical: exact };

  const hit = ALIASES.find((a) => a.re.test(clean));
  if (hit) return { title: hit.topic, known: true, canonical: hit.topic };

  // A TYPO IS NOT A NEW SUBJECT (2026-12-05: his memory held "Sotsiales" next to "Soziales"). One or two letters off a
  // canonical name is a spelling of that name, not a new area — otherwise every slip becomes another topic nobody
  // retrieves from.
  const folded = normaliseTopic(clean);
  const near = CANONICAL_TOPICS.find((t) => {
    const target = normaliseTopic(t);
    return target.length >= 6 && editDistance(folded, target) <= 2;
  });
  if (near) return { title: near, known: true, canonical: near };

  // Unknown subject: keep it (a new area must be storable) but say so. Capitalised, single-spaced, no trailing noise.
  const normalised = clean.charAt(0).toUpperCase() + clean.slice(1);
  return { title: normalised, known: false, canonical: null };
}

/** Levenshtein distance, small and dependency-free — only ever called on short topic names. */
function editDistance(a: string, b: string): number {
  const rows = a.length + 1;
  const cols = b.length + 1;
  const grid: number[][] = Array.from({ length: rows }, (_, i) => [i, ...Array(cols - 1).fill(0)]);
  for (let j = 1; j < cols; j++) grid[0][j] = j;
  for (let i = 1; i < rows; i++) {
    for (let j = 1; j < cols; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      grid[i][j] = Math.min(grid[i - 1][j] + 1, grid[i][j - 1] + 1, grid[i - 1][j - 1] + cost);
    }
  }
  return grid[rows - 1][cols - 1];
}

/** Two topic rows that name the same subject — used by the merge script and by the memory-hygiene checks. */
export function sameTopic(a: string, b: string): boolean {
  return normaliseTopic(canonicalTopic(a).title) === normaliseTopic(canonicalTopic(b).title);
}
