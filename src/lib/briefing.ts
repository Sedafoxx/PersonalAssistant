// A CONVERSATION BRIEFING — what "brief mich" means, in one place (2026-12-20).
//
// His own spec, from the chat on 2026-12-19 14:15 ("info an die coding ki"):
//
//   "wenn es heisst du sollst mich briefen, dann will ich einerseits so eine zusammenfassung über was wir
//    letztes mal geredet haben und so follow up fragen, also auch wenn sie gemeint hat sie hat in den nächsten
//    tagen das und das will ich fragen wie das und das war. plus eine zusammenfassung über die dinge die bei mir
//    so waren. und zwar nicht dass ich ein date hatte sondern halt themen, die vielleicht passen für ein date.
//    also ja ich war auf einem konzert. aber ich würd halt nicht sagen, mit der kathi war ich auf einem konzert"
//
// and, when he asked again on 2026-12-20: "es geht mir darum, dass ich für ein gespräch geprepped werde.
// natürlich je nach context".
//
// Until now there was NO briefing in the app: "brief mich" met a general assistant that answered from whatever
// memory retrieval happened to surface, so every briefing had a different shape — 16.12. only her facts,
// 17.12. first the evening plan (he had to ask "ja aber was hatte ich mir zu ihr aufgeschrieben"), 19.12. a
// briefing that mixed Josie's plans with Denise's. The rule he wrote into memory ("date_briefing_idee") was
// stored as a fact about a wish, not as behaviour.
//
// This module is the definition: WHAT goes into a briefing (her facts, the follow-ups that are still open, what
// was going on in HIS life) and the SHAPE the answer has to have. The tool `brief_me` returns it; the model only
// phrases it.

import { getActiveFacts, getTopics, slugifyTopic, type MemoryFact, type MemoryTopic } from "./memory";
import { listLoops, type OpenLoop } from "./loops";
import { getReflectionHistory } from "./reflection";
import { getDayAffirmation } from "./affirmation-day";
import { logicalDay } from "./dates";

// --- the kinds of conversation ----------------------------------------------

/**
 * A briefing for a DATE and a briefing for a CONFLICT talk are not the same briefing ("natürlich je nach
 * context"): the date wants her facts, follow-up questions and his own topics; the talk wants the thread, what
 * is settled, and the goal. `general` is a person-centred brief with no occasion named — the date shape.
 */
export type BriefKind = "date" | "talk" | "work" | "general";

/** The kind, from the model's own guess or the words around the request. Pure. */
export function briefKind(kind: unknown, context = ""): BriefKind {
  const k = String(kind ?? "").toLowerCase().trim();
  if (k === "date" || k === "talk" || k === "work" || k === "general") return k;
  const c = String(context ?? "").toLowerCase();
  if (/\b(gespr(ä|ae)ch|aussprache|kl(ä|ae)r\w*|konflikt|streit|rede\w*|konfrontation)\b/.test(c)) return "talk";
  if (/\b(meeting|termin|pr(ä|ae)sentation|interview|bewerbung|vorstellungsgespr(ä|ae)ch|chef\w*|verhandlung)\b/.test(c))
    return "work";
  if (/\b(date|treffen|verabredung)\b/.test(c)) return "date";
  return "general";
}

// --- the follow-up question, his second wish --------------------------------

/**
 * DOES THIS FACT NAME SOMETHING THAT WAS STILL TO COME (or just happened)? "sie hat in den nächsten tagen das
 * und das" → "will ich fragen wie das und das war". Only a fact with a time anchor can become that question:
 * "Weihnachtsfeier der Nachhilfe-Crew im 22.", "morgen: Beitrag von ihrer Freundin und ihr", "startet Samstag
 * neu bei John Reeds". Pure, so the rule can be tested without a database.
 */
export function isTimely(value: string, key = ""): boolean {
  const text = `${key} ${value}`.toLowerCase();
  return /\b(heute|morgen|gestern|(ü|ue)bermorgen|wochenende|(samstag|sonntag|montag|dienstag|mittwoch|donnerstag|freitag)|n(ä|ae)chste\w*|bald|demn(ä|ae)chst|am\s+\d|im\s+\d|j(ä|ae)nner|februar|m(ä|ae)rz|april|juni|juli|august|september|oktober|november|dezember|startet|fliegt|f(ä|ae)hrt|plant|zur(ü|ue)ck)\b/.test(
    text
  );
}

/** One line per follow-up: the open thread's own words, then the dated facts. Pure. */
export function followUpsFrom(loops: OpenLoop[], facts: MemoryFact[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (line: string): void => {
    const clean = line.replace(/\s+/g, " ").trim();
    if (clean.length < 8) return;
    const key = clean.toLowerCase().slice(0, 60);
    if (seen.has(key)) return;
    seen.add(key);
    out.push(clean);
  };
  for (const l of loops) {
    const rest = l.thread.trim();
    if (rest) add(rest.charAt(0).toUpperCase() + rest.slice(1));
  }
  for (const f of facts) {
    if (isTimely(f.value, f.key)) add(`${f.key}: ${f.value}`);
  }
  return out.slice(0, 10);
}

// --- what was going on in HIS life ------------------------------------------

/** Topics that are machinery (a plan, a reflexion, a register), not something that happened to him. Pure. */
export const NOT_HIS_LIFE = new Set([
  "tagesplan",
  "tagesstruktur",
  "tagesablauf",
  "reflexion",
  "zusammenarbeit-mit-dem-assistenten",
  "coaching",
  "kueche-vorraete",
  "verfuegbarkeit-zeiten",
  "offene-faeden",
  "beziehung",
  "routinen",
  "ziele",
]);

/**
 * HIS OWN LAST DAYS, for the "was bei mir so war" part. The reflections are his own words ("Radfahren mit Josie,
 * dann mit Dani bei Creative Connection"), the facts are the record ("3× Gym diese Woche, Jahresabo
 * abgeschlossen"). Both may NAME other people — that is what the recipe forbids in the ANSWER ("nicht 'mit der
 * Kathi', nur 'ich war auf einem Konzert'"): the model rewrites them, the app only hands them over.
 *
 * Her own topic and the topics that are machinery are left out, so the material is about HIM (the 20 facts in
 * the Denise topic are her business, not his news). Pure.
 */
export function hisRecentLines(
  reflections: { day: string; went_well: string | null }[],
  facts: (MemoryFact & { topicSlug?: string })[],
  aboutSlug: string | null
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (line: string): void => {
    const clean = line.replace(/\s+/g, " ").trim();
    if (clean.length < 12) return;
    const key = clean.toLowerCase().slice(0, 48);
    if (seen.has(key)) return;
    seen.add(key);
    out.push(clean);
  };
  const words = (s: string): string[] => s.toLowerCase().match(/[a-zäöüß]{6,}/g) ?? [];
  const reflectionWords: string[][] = [];
  for (const r of reflections) {
    if (r.went_well && r.went_well.trim()) {
      add(`${r.day}: ${r.went_well.trim()}`);
      reflectionWords.push(words(r.went_well));
    }
  }
  // A FACT THAT ONLY REPEATS WHAT THE REFLECTION ALREADY SAYS IS NOISE ("Mit neuen Lichtern dekoriert" after
  // "Zuhause mit Lichtern dekoriert"): if every long word of the fact already appears in a reflection line, the
  // line itself is the better source — it is his own sentence.
  const said = (value: string): boolean => {
    const w = words(value);
    if (!w.length) return false;
    return reflectionWords.some((line) => w.every((word) => line.includes(word)));
  };
  for (const f of facts) {
    const slug = f.topicSlug ?? "";
    if (NOT_HIS_LIFE.has(slug) || (aboutSlug && slug === aboutSlug)) continue;
    if (f.kind === "register") continue;
    if (said(f.value)) continue;
    add(f.value);
  }
  return out.slice(0, 12);
}

// --- reading the store ------------------------------------------------------

export interface Briefing {
  kind: BriefKind;
  about: string | null;
  /** The day's affirmation, if Nova wrote one — his "affirmationen" in the briefing. */
  affirmation: string | null;
  /** What is known about the person (facts, newest first), and the topic summary when there is one. */
  aboutThem: string[];
  /** Open questions worth asking: open threads + the facts with something still to come. */
  followUps: string[];
  /** The open threads with this person, as one line each (the goal of a talk lives here). */
  threads: string[];
  /** What was going on with HIM lately — raw, names included; the answer must not carry them. */
  yourLife: string[];
  /** What is missing, so the answer can say so instead of inventing. */
  missing: string[];
}

export interface BriefingRequest {
  about?: string;
  kind?: string;
  /** What he said around the request, for picking the kind when none was given. */
  context?: string;
  day?: string;
}

/** Find her topic: the slug of the name, or a topic title that contains it. Pure. */
export function topicFor(topicList: MemoryTopic[], about: string | null): MemoryTopic | null {
  if (!about) return null;
  const slug = slugifyTopic(about);
  if (!slug) return null;
  return (
    topicList.find((t) => t.slug === slug) ??
    topicList.find((t) => t.slug.includes(slug) || slug.includes(t.slug) || t.title.toLowerCase() === about.toLowerCase()) ??
    null
  );
}

const SLICE = 180;

export async function buildBriefing(req: BriefingRequest = {}): Promise<Briefing> {
  const aboutRaw = (req.about ?? "").trim();
  const about = aboutRaw || null;
  const kind = briefKind(req.kind, req.context ?? aboutRaw);

  const [topics, allFacts, loops, reflections, affirmationRow] = await Promise.all([
    getTopics(),
    getActiveFacts(),
    listLoops({ state: "open", limit: 60 }),
    getReflectionHistory(9),
    getDayAffirmation(req.day ?? logicalDay()).catch(() => null),
  ]);

  const personTopic = topicFor(topics, about);
  const aboutSlug = personTopic?.slug ?? (about ? slugifyTopic(about) : null);
  const topicById = new Map(topics.map((t) => [t.id, t]));

  const nameRe = about ? new RegExp(`\\b${about.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i") : null;

  // Her facts: the whole topic, newest first — and, when she has no topic of her own (Joule does not: his
  // story lives in "Beziehung" and in the thread "joule_gespraech"), every fact that NAMES her. Without that
  // fallback the talk briefing about a person was empty, and an empty briefing is how a model starts inventing.
  const herTopicFacts = personTopic ? allFacts.filter((f) => f.topic_id === personTopic.id) : [];
  const namedFacts = nameRe
    ? allFacts.filter((f) => f.topic_id !== personTopic?.id && (nameRe.test(f.value) || nameRe.test(f.key)))
    : [];
  const seenIds = new Set<string>();
  const herFacts = [...herTopicFacts, ...namedFacts]
    .sort((a, b) => (a.updated_at < b.updated_at ? 1 : -1))
    .filter((f) => (seenIds.has(f.id) ? false : (seenIds.add(f.id), true)));

  const aboutThem: string[] = [];
  if (personTopic?.summary) aboutThem.push(`(Kurzfassung) ${personTopic.summary.slice(0, 400)}`);
  for (const f of herFacts.slice(0, 11)) {
    const where = f.topic_id === personTopic?.id ? "" : `[${topicById.get(f.topic_id)?.title ?? "?"}] `;
    aboutThem.push(`${where}${f.key}: ${f.value.slice(0, SLICE)}`);
  }

  // The threads: the subject names the person, or the thread itself does. With no person named, the open
  // threads themselves are the briefing (that is the honest answer to a bare "brief mich").
  const herLoops = about
    ? loops.filter((l) => {
        if (nameRe && (nameRe.test(l.subject) || nameRe.test(l.thread))) return true;
        return personTopic ? slugifyTopic(l.subject) === personTopic.slug : false;
      })
    : loops.slice(0, 6);
  const threads = herLoops.map((l) =>
    `${l.thread}${l.detail ? ` — ${l.detail.slice(0, 140)}` : ""}${l.next_step ? ` → ${l.next_step.slice(0, 120)}` : ""}`.slice(0, 300)
  );

  // Follow-ups: the open threads for her first, then her facts with something still to come.
  const followUps = followUpsFrom(herLoops, herFacts);

  // His life: the reflections in his own words + the recent facts from the topics that are not hers / machinery.
  const since = new Date(Date.now() - 9 * 86400000).toISOString();
  const recent = allFacts
    .filter((f) => f.updated_at >= since)
    .sort((a, b) => (a.updated_at < b.updated_at ? 1 : -1))
    .map((f) => ({ ...f, topicSlug: topicById.get(f.topic_id)?.slug }))
    .slice(0, 60);
  // "Was bei mir los war" belongs to a DATE briefing (and the general, person-centred one). A talk or a work
  // briefing is about the thread — his week is not the material there, it only costs tokens.
  const wantsHisLife = kind === "date" || kind === "general";
  const yourLife = wantsHisLife
    ? hisRecentLines(
        reflections.map((r) => ({ day: r.day, went_well: r.went_well })),
        recent,
        aboutSlug
      )
    : [];

  const missing: string[] = [];
  if (about && !personTopic && namedFacts.length === 0) missing.push(`kein Memory-Topic und keine Fakten zu "${about}"`);
  if (about && aboutThem.length === 0) missing.push(`keine Fakten über ${about}`);
  if (about && followUps.length === 0) missing.push("kein offener Follow-up");
  if (wantsHisLife && yourLife.length === 0) missing.push("keine eigenen Erlebnisse der letzten Tage");

  return {
    kind,
    about,
    affirmation: affirmationRow?.text?.trim() ? affirmationRow.text.trim().slice(0, 200) : null,
    aboutThem,
    followUps,
    threads,
    yourLife,
    missing,
  };
}

// --- the shape the answer has to have ---------------------------------------

const RECIPE_PERSON = [
  "So antwortest du — auf DEUTSCH, höchstens ~15 Zeilen, in genau diesen drei Abschnitten:",
  "1) **Letztes Mal** — 2–4 Stichpunkte, worüber ihr beim letzten Mal geredet habt (aus ihren Fakten, das Neueste zuerst).",
  "2) **Fragen** — 2–3 konkrete Fragen, die er stellen kann: zuerst die offenen Follow-ups als Frage formulieren (aus „Follow-ups“, z. B. „Wie war …?“), dann 1–2, die zu ihr passen.",
  "3) **Deine Themen** — 2–3 Dinge, die bei IHM los waren (aus „Was bei dir los war“), als reine Themen in der ICH-Form: „Ich war auf einem Konzert“, „Ich habe dreimal trainiert“.",
  "   NIEMALS ein Name einer Person, kein „Date mit …“, nicht „mit der Kathi“ — nur „ich war auf einem Konzert“.",
  "Wenn eine Affirmation dasteht, stell sie als einen Satz voran. Erfinde nichts, was nicht in diesem Briefing steht.",
].join("\n");

const RECIPE_TALK = [
  "So antwortest du — auf DEUTSCH, höchstens ~15 Zeilen, in genau diesen drei Abschnitten:",
  "1) **Worum es geht** — 2–3 Stichpunkte: der offene Faden mit dieser Person und die Lage drumherum (aus „Offene Fäden“ und ihren Fakten).",
  "2) **Was du sicher weißt** — die Punkte, die belegt sind. Was nur seine Theorie ist, sagst du als Theorie, nicht als Fakt.",
  "3) **Dein Ziel / dein Satz** — was er aus dem Gespräch mitnehmen will (aus dem Faden bzw. next_step), als ein Satz, mit dem er reingehen kann.",
  "Wenn eine Affirmation dasteht, stell sie als einen Satz voran. Erfinde nichts, was nicht in diesem Briefing steht.",
].join("\n");

const RECIPE_WORK = [
  "So antwortest du — auf DEUTSCH, höchstens ~15 Zeilen, in genau diesen drei Abschnitten:",
  "1) **Worum es geht** — der Faden/das Projekt, um das es geht (aus „Offene Fäden“).",
  "2) **Dein Stand** — die belegten Zahlen und Fakten dazu.",
  "3) **Dein Ziel** — ein Satz, was bei dem Termin rauskommen soll.",
  "Erfinde nichts, was nicht in diesem Briefing steht.",
].join("\n");

const RECIPE_SELF = [
  "So antwortest du — auf DEUTSCH, höchstens ~12 Zeilen:",
  "1) **Worum es geht** — die offenen Fäden, kürzeste Form (aus „Offene Fäden“).",
  "2) **Deine Themen** — 2–3 Dinge, die bei IHM los waren (aus „Was bei dir los war“), in der ICH-Form, ohne Namen von Personen.",
  "Erfinde nichts, was nicht in diesem Briefing steht.",
].join("\n");

export function recipeFor(kind: BriefKind, about?: string | null): string {
  if (kind === "talk") return RECIPE_TALK;
  if (kind === "work") return RECIPE_WORK;
  // a "general" briefing with NO person is not a person briefing: there is nobody to describe or ask about
  if (kind === "general" && !about) return RECIPE_SELF;
  return RECIPE_PERSON;
}

/** The block the model reads. One briefing, labelled, with the recipe at the end. Plain text on purpose. */
export function formatBriefing(b: Briefing): string {
  const lines: string[] = [];
  lines.push(`=== BRIEFING (${b.kind}${b.about ? ` · ${b.about}` : ""}) ===`);
  if (b.affirmation) lines.push(`Affirmation heute: „${b.affirmation}“`);
  if (b.aboutThem.length) {
    lines.push("\n## Was du über sie/ihn weißt (das Neueste zuerst)");
    for (const f of b.aboutThem) lines.push(`- ${f}`);
  }
  if (b.followUps.length) {
    lines.push("\n## Follow-ups (offen — er will fragen, wie das war)");
    for (const f of b.followUps) lines.push(`- ${f}`);
  }
  if (b.threads.length && (b.kind !== "date" || !b.about)) {
    lines.push("\n## Offene Fäden");
    for (const t of b.threads) lines.push(`- ${t}`);
  }
  if (b.yourLife.length) {
    lines.push("\n## Was bei dir los war (letzte Tage — Rohmaterial, Namen nur für dich)");
    for (const y of b.yourLife) lines.push(`- ${y}`);
  }
  if (b.missing.length) lines.push(`\nFehlt: ${b.missing.join("; ")}.`);
  lines.push(`\n#####\n${recipeFor(b.kind, b.about)}`);
  return lines.join("\n");
}

/** One call for the tool: read, build, render. */
export async function briefMe(req: BriefingRequest = {}): Promise<string> {
  const b = await buildBriefing(req);
  return formatBriefing(b);
}
