import { llmClient, LLM_MODEL, LIGHT_REASONING } from "./llm";
import { createServiceClient } from "./supabase";
import { embed, embedMany } from "./embeddings";
import { logicalDay } from "./dates";

// --- living memory ----------------------------------------------------------
//
// A maintained store of facts the coach keeps CURRENT instead of accumulating.
// A fact is a (topic, key) pair with one live value; writing the same key again
// supersedes the old value rather than adding a contradicting row. Nothing in
// this module ever issues a delete — superseded values stay for history.

const TOPIC_COLS = "id,slug,title,summary,summary_updated_at,updated_at";
const FACT_COLS =
  "id,topic_id,key,value,status,kind,pinned,source,source_ref,confidence,verify_after,verified_at,superseded_by,created_at,updated_at,expires_at";

export type FactStatus = "active" | "superseded" | "pending_removal";

/**
 * WHAT KIND OF TRUTH A FACT IS. Without this, "tofu: none left" and "career goal:
 * move toward leadership" were the same row with the same lifetime, so the
 * volatile one went stale silently and contradicted newer facts.
 *   durable — true for weeks: preferences, people, patterns, goals
 *   state   — true until reality moves: pantry, current reading, where he is
 *   derived — a conclusion Nova drew itself, not something the user said
 */
export type FactKind = "durable" | "state" | "derived" | "register";
// `register` is the one kind that is NOT a record of something that happened: it is a value that gets
// overwritten, is injected whole on every turn, and is edited item by item (see registers.ts). The
// other three are events — a newer value supersedes an older one, and the older one is history worth
// keeping. A register is the fridge, not the story of the fridge.

/** Topics whose facts rot fast, so a state fact in them ages sooner. */
const VOLATILE_TOPIC_HINTS = [
  "küche",
  "kueche",
  "vorrat",
  "vorräte",
  "vorraete",
  "kochen",
  "einkauf",
  "pantry",
  "kitchen",
  "fridge",
  "stock",
];
const STATE_VERIFY_DAYS = 7;
const VOLATILE_VERIFY_DAYS = 3;

/**
 * When a fact should be re-checked, or null when it never needs to be. Only
 * `state` facts age: a preference is not made false by the passage of time.
 */
export function defaultVerifyAfter(
  topicTitle: string,
  kind: FactKind,
  from: Date = new Date()
): string | null {
  if (kind !== "state") return null;
  const lower = topicTitle.toLowerCase();
  const days = VOLATILE_TOPIC_HINTS.some((h) => lower.includes(h))
    ? VOLATILE_VERIFY_DAYS
    : STATE_VERIFY_DAYS;
  return new Date(from.getTime() + days * 864e5).toISOString();
}

/** True when a fact is past its verify date — label it, never delete it. */
export function isStale(fact: { verify_after?: string | null }, now = Date.now()): boolean {
  if (!fact.verify_after) return false;
  const t = Date.parse(fact.verify_after);
  return !Number.isNaN(t) && t < now;
}

/**
 * The EVIDENCE that a value is about NOW rather than about how things are.
 *
 * Why this exists (2026-09-22): the extractor typed PLANS as `durable` — "täglich geplant, heute
 * offen", "heute geplant", "webcoden um 18:00", next_dish = "Linsen-Dal" — and defaultVerifyAfter
 * never ages a durable fact, so not one of them could ever be labelled stale. That is the same
 * defect as the 2026-09-20 garlic failure ("you have no garlic", with chicken offered to a vegan),
 * and it had already been repaired by hand three times (the kitchen fix, retire-facts,
 * merge-memory-slots) — which is the definition of a rule that belongs in code.
 *
 * THE DOUBTFUL CASES ARE DECIDED BY ASYMMETRY: a durable fact wrongly demoted to `state` merely
 * gains a re-check date, and if it ages it is LABELLED for the prompt ("may be stale — ask, do not
 * assert"). A state fact wrongly kept durable is read back weeks later as current fact. So when the
 * evidence is thin, the answer is `state`.
 */
const TRANSIENT_VALUE_EVIDENCE: { re: RegExp; why: string; maxLen?: number }[] = [
  // A time word anchors the claim to a day — but a hyphen right after it means a compound NOUN
  // ("Morgen-Workout", "Morgen-Checkliste"), which is a routine, not a plan for tomorrow.
  {
    re: /\b(heute|gestern|morgen|übermorgen|today|tomorrow|tonight)\b(?!\s*[-–])/i,
    why: "a time word anchors it to a day",
  },
  // An explicit plan. Deliberately NOT "plant": "plant-based" is a preference, not a plan.
  {
    re: /\b(geplant|planned|planning|steht an|wartet|vorhat)\b/i,
    why: "it says it is planned",
  },
  { re: /\bauf (der )?(einkaufsliste|kaufen)\b/i, why: "shopping-list phrasing" },
  { re: /\b(noch )?offen\b/i, why: "it says something is still open" },
  // A clock time. A dot separator needs the word "Uhr", because "3.000" is money and "22.09" is a
  // date — the first version read both as clock times, which is how a salary anchor got a re-check
  // date for the wrong reason.
  // A clock time and a date, and BOTH only count in a SHORT value.
  //
  // WHY THE LENGTH GATE (2026-09-27, caught on my own writing): a preference was recorded with the
  // date of the conversation quoted inside it — "... (25.-26.09.2026)" — and the date evidence
  // demoted a durable preference to `state`, which would have given it a re-check date and a
  // "may be stale" label it can never satisfy. The rule that separates the two cases is length: a
  // PLAN is short ("Zahnarzt am 3.10.", "Anruf 20 Uhr"), while a sentence long enough to be a
  // description is describing something and merely mentioning a date. Same family as the
  // "Morgen-Workout" and "3.000 net" false positives the earlier tightening fixed.
  { re: /\b\d{1,2}:\d{2}\b/, why: "it names a clock time", maxLen: 120 },
  { re: /\b\d{1,2}\.\d{2}\s*(?:uhr|h)\b/i, why: "it names a clock time", maxLen: 120 },
  // A date: a plausible day.month, and NOT a thousands separator — "(?!\d)" is what keeps
  // "3.000 net" out, and the month range is what keeps "17.00" out.
  {
    re: /\b(?:3[01]|[12][0-9]|0?[1-9])\.(?:1[0-2]|0?[1-9])(?!\d)\.?/,
    why: "it names a date (a snapshot of one moment)",
    maxLen: 120,
  },
];

/**
 * Keys that NAME a plan or a moving target. Time words are deliberately absent: "morgen-workout"
 * is the name of a routine, and the morning is not what makes it true. A time word in a VALUE is
 * evidence; a time word in a KEY is usually just part of a compound noun.
 */
const TRANSIENT_KEY =
  /^(plan|geplant|geplantes|next_|naechst|nächst|aktuell|current|reminder|erinnerung|offen)/i;

/**
 * WHY a fact looks transient, with the words that matched.
 *
 * Returning the reason rather than a bare boolean is not decoration. Re-classifying the ~95
 * already-stored facts this affects is only defensible if every single one can be read and
 * justified — the same lesson as the merge script, where a dry run that did not say WHY would have
 * hidden the fact that a "duplicate" was really a durable truth fighting a state value. It also
 * makes the false positives (a routine that happens to mention "morgen") visible instead of silent.
 */
export function transientEvidence(
  key: string,
  value: string
): { why: string; match: string } | null {
  const inKey = TRANSIENT_KEY.exec(key.trim());
  if (inKey) return { why: "the key names a plan or a moving target", match: inKey[0] };
  for (const e of TRANSIENT_VALUE_EVIDENCE) {
    // Evidence that only holds in a short value (see maxLen above).
    if (e.maxLen && value.length > e.maxLen) continue;
    const m = e.re.exec(value);
    if (m) return { why: e.why, match: m[0] };
  }
  return null;
}

/** True when the evidence says this is a fact about NOW rather than about how things are. */
export function looksTransient(key: string, value: string): boolean {
  return transientEvidence(key, value) !== null;
}

/**
 * The FLOOR on a fact's kind, applied at the one write path so that no caller can bypass it.
 * `state` is already the cautious answer and `derived` is Nova's own conclusion, so both pass
 * through untouched; a `durable` claim is downgraded when the evidence says it is really about now.
 */
export function inferKind(key: string, value: string, claimed: FactKind = "durable"): FactKind {
  if (claimed !== "durable") return claimed;
  return looksTransient(key, value) ? "state" : "durable";
}

/**
 * Is this fact a STANDING INSTRUCTION — a rule about how the assistant should work, not a fact about
 * the world?
 *
 * WHY (2026-09-27, found in the live memory): his rule of 2026-09-24 — "du musst einfach eine source
 * of truth nämlich das register" — was saved as an ordinary fact, and two days later a later write
 * SUPERSEDED it. The note survived; the rule was gone. A rule the next message can overwrite is not
 * a rule.
 *
 * The trigger is deliberately narrow and deterministic: the KEY has to name it. Nothing infers an
 * instruction from prose, because a guess that pins the wrong fact is worse than a missed pin.
 *
 * ONE definition on purpose. While this was being built, a second copy of the same predicate grew
 * next to it under a different name (`RULE_KEY`/`isRule`); two spellings of one rule is how the two
 * drift apart, so they were merged here on 2026-09-29 and the alias simply calls this.
 */
export function isStandingInstruction(key: string): boolean {
  return /^(regel|rule|rules|standing|instruktion|instruction|vorgabe|stil|kommunikation|preference)/i.test(
    key.trim()
  );
}

/**
 * "5 days ago" for a summary heading, "" when it was written today. Pure and
 * exported so it can be checked without a database.
 *
 * Age is the piece of information whose ABSENCE caused the kitchen failure of
 * 2026-09-20: the pantry facts were five days old and rendered exactly like
 * today's news, so the assistant said "you have no garlic" (and offered chicken
 * to a vegan) with full confidence. The age is SHOWN, not interpreted — the
 * prompt decides whether to use it or to ask.
 */
// --- short-term facts (2026-12-23) -------------------------------------------
//
// A fact that is true only for a while: today's workout, what is in the oven, which machine is free.
// Measured before this existed: the extractor wrote those as ordinary `state` facts and they stayed —
// "workout_heute", "nächstes_gerät", "geraeteverfuegbarkeit" in the Sport topic — one of the reasons the
// store reached 584 active facts and had to be cleaned by hand. See migration 0061.
export type FactTtl = "today" | "24h" | "week";

/**
 * WHEN A SHORT-LIVED FACT ENDS. `today` follows the app day (04:00 boundary, same as logicalDay), the
 * others are plain offsets — the wall clock, not his patience.
 */
export function expiresFor(ttl: FactTtl, now = new Date()): string {
  if (ttl === "today") {
    const [y, m, d] = logicalDay(now).split("-").map(Number);
    return new Date(y, m - 1, d + 1, 4, 0, 0).toISOString();
  }
  return new Date(now.getTime() + (ttl === "week" ? 7 : 1) * 864e5).toISOString();
}

/** Has this short-lived fact run out? A long-term fact (no expires_at) never does. */
export function isExpired(fact: { expires_at?: string | null }, now = Date.now()): boolean {
  if (!fact.expires_at) return false;
  const t = Date.parse(fact.expires_at);
  return Number.isFinite(t) && t <= now;
}

export function ageLabel(iso?: string | null, now = Date.now()): string {
  if (!iso) return "";
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "";
  const days = Math.floor((now - t) / 86_400_000);
  if (days < 1) return "";
  return days === 1 ? "1 day ago" : `${days} days ago`;
}

/**
 * The same age, compact, for a fact line: "5d", "" when confirmed today.
 *
 * Two forms on purpose. The long one belongs in a heading, where it is read once
 *; the short one belongs on every fact, where it is a COST. The first version
 * used "last confirmed 5 days ago" on each line and moved the whole memory block
 * ~30 chars per fact over the budget — which silently pushed the oldest topic out
 * of the window and broke `memory:retrieval:test` check 2 (a fact findable only
 * by meaning, which is exactly what the budget guards). The test caught it; the
 * legend for "(5d)" and "[stale]" lives once in the system prompt instead.
 */
export function ageDays(iso?: string | null, now = Date.now()): string {
  if (!iso) return "";
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "";
  const days = Math.floor((now - t) / 86_400_000);
  return days < 1 ? "" : `${days}d`;
}

export interface MemoryTopic {
  id: string;
  slug: string;
  title: string;
  summary: string | null;
  summary_updated_at: string | null;
  updated_at: string;
}

export interface MemoryFact {
  id: string;
  topic_id: string;
  key: string;
  value: string;
  status: FactStatus;
  kind: FactKind;
  pinned: boolean;
  source: string | null;
  source_ref: string | null;
  confidence: number;
  verify_after: string | null;
  verified_at: string | null;
  superseded_by: string | null;
  created_at: string;
  updated_at: string;
  /** SHORT-TERM (2026-12-23): shown until this instant, gone afterwards. NULL = long-term. */
  expires_at?: string | null;
}

// --- pure helpers -----------------------------------------------------------

// Topic title → slug: German diacritics are transliterated first (ä→ae, ö→oe,
// ü→ue, ß→ss), then lowercased, trimmed, runs of any other non-alphanumeric
// collapsed to a single "-", and leading/trailing dashes dropped.
//
// Transliterating rather than stripping matters twice over here: this user
// writes German topic titles, so stripping mangles every one of them
// ("Küche" → "k-che", "Vorräte" → "vorr-te"), and it also risks a collision,
// since "Küche" and a literal "K-che" would otherwise slugify identically and
// silently merge two different topics. Pure + exported so it can be checked
// without a database.
export function slugifyTopic(title: string): string {
  return title
    .replace(/Ä/g, "Ae")
    .replace(/Ö/g, "Oe")
    .replace(/Ü/g, "Ue")
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

// --- LLM (mirrors coach.ts / journal.ts: DeepSeek-safe, single user message) --

// One subject, one topic — the closed vocabulary and its alias map (2026-12-05).
import { canonicalTopic } from "./memory-topics";

// Shared client and model name (2026-10-03 refactor review) — see src/lib/llm.ts.
const llm = llmClient;
const MODEL = LLM_MODEL;

// --- topics -----------------------------------------------------------------

// All topics, most recently active first.
export async function getTopics(): Promise<MemoryTopic[]> {
  try {
    const db = createServiceClient();
    const { data, error } = await db
      .from("memory_topics")
      .select(TOPIC_COLS)
      .order("updated_at", { ascending: false });
    if (error) throw new Error(error.message);
    return (data ?? []) as MemoryTopic[];
  } catch {
    return [];
  }
}

// Resolve a topic by slug, creating it when missing. Safe against a concurrent
// create: a duplicate-slug insert error falls back to a re-read.
export async function getOrCreateTopic(title: string): Promise<MemoryTopic> {
  // ONE SUBJECT, ONE TOPIC (2026-12-05). This function used to take whatever title the extractor produced, and his
  // memory grew to SEVENTY-THREE topics: Arbeit split over six, relationships over five, day planning over six. A
  // retrieval can only surface a few topics per turn, so a fact filed under "Arbeit & KI" was invisible to a question
  // about "Arbeit" — which is what "Nova has trouble organising important information" felt like from the outside.
  //
  // `canonicalTopic` maps the free text onto the closed vocabulary (memory-topics.ts). A genuinely new subject is
  // still stored — the system must not refuse to learn — but it is PRINTED, so the vocabulary cannot drift in silence.
  const chosen = canonicalTopic(title);
  if (!chosen.known) {
    console.log(`  [memory] new topic outside the vocabulary: "${chosen.title}" (extractor said "${title.trim()}")`);
  }
  const clean = chosen.title;
  const slug = slugifyTopic(clean) || "general";
  const db = createServiceClient();

  const { data: existing, error: readErr } = await db
    .from("memory_topics")
    .select(TOPIC_COLS)
    .eq("slug", slug)
    .maybeSingle();
  if (readErr) throw new Error(readErr.message);
  if (existing) return existing as MemoryTopic;

  const { data: created, error: insertErr } = await db
    .from("memory_topics")
    .insert({ slug, title: clean || slug })
    .select(TOPIC_COLS)
    .maybeSingle();
  if (!insertErr && created) return created as MemoryTopic;

  // Concurrency: another writer created the same slug between our read and
  // insert. Re-read and return theirs rather than throwing.
  const { data: again, error: reErr } = await db
    .from("memory_topics")
    .select(TOPIC_COLS)
    .eq("slug", slug)
    .maybeSingle();
  if (reErr) throw new Error(reErr.message);
  if (again) return again as MemoryTopic;
  throw new Error(insertErr?.message ?? `Could not create topic "${clean}"`);
}

// --- facts ------------------------------------------------------------------

/**
 * HOW MANY ROWS THE API WILL HAND BACK AT MOST, whatever the query asks for.
 *
 * PostgREST applies a server-side `db-max-rows` cap — 1000 on Supabase — and SILENTLY truncates. A query without a
 * limit therefore looks like "all of them" and is not.
 */
const PAGE = 1000;

// Active facts, pinned first then most recently updated. Optionally one topic.
//
// PAGINATED, AND THAT IS THE FIX (2026-12-05). His memory holds 2,296 active facts; this function used to ask for all
// of them with no limit, so it received 1,000 and nothing said so. Everything built on it — the nightly review,
// consolidation, the slot vocabulary the extractor reuses — was reasoning about LESS THAN HALF of what she knows, and
// the half it missed is the older part of every big topic (Küche & Vorräte alone has 526). That is the mechanical
// half of his complaint, "Nova has trouble organising important information": not a ranking problem, a visibility one.
//
// The ordering has an `id` tiebreak on purpose: `pinned, updated_at` is not unique, and paging over a non-unique sort
// order can repeat one row and skip another — which would be a new, subtler version of the same bug.
async function readActiveFacts(topicId?: string): Promise<MemoryFact[]> {
  const db = createServiceClient();
  const out: MemoryFact[] = [];
  for (let from = 0; ; from += PAGE) {
    let q = db.from("memory_facts").select(FACT_COLS).eq("status", "active");
    if (topicId) q = q.eq("topic_id", topicId);
    const { data, error } = await q
      .order("pinned", { ascending: false })
      .order("updated_at", { ascending: false })
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    const page = (data ?? []) as MemoryFact[];
    out.push(...page);
    if (page.length < PAGE) break;
  }
  return out;
}

export async function getActiveFacts(topicId?: string): Promise<MemoryFact[]> {
  try {
    // SHORT-LIVED FACTS STOP BEING "ACTIVE" THE MOMENT THEY EXPIRE (2026-12-23). The row is still there
    // (status unchanged until the nightly compaction buries it), but every reader of this function —
    // retrieval, the vocabulary, the extractor — must stop seeing it.
    const now = Date.now();
    return (await readActiveFacts(topicId)).filter((f) => !isExpired(f, now));
  } catch {
    return [];
  }
}

/**
 * EVERY active row INCLUDING the short-lived ones past their expiry — what the nightly sweep has to see
 * (memory-compact.ts): a row that getActiveFacts() already hides still has to be buried, or the store
 * counts 12 facts that nothing will ever show. Never use this for a prompt.
 */
export async function activeFactsIncludingExpired(): Promise<MemoryFact[]> {
  return readActiveFacts();
}

/**
 * The short-term tier itself: facts that are true right now and carry an expiry. Rendered as its own
 * small block in the live context (coach.ts) — that is what makes them "now" rather than "knowledge".
 */
export async function ephemeralFacts(now = Date.now()): Promise<MemoryFact[]> {
  const all = await getActiveFacts();
  return all
    .filter((f) => f.expires_at && !isExpired(f, now))
    .sort((a, b) => (b.updated_at ?? "").localeCompare(a.updated_at ?? ""));
}

// --- the vocabulary the extractor has to REUSE -------------------------------

/**
 * The measured defect this exists for (2026-09-20): the extractor prompt told the
 * model to "reuse an existing topic when one fits" and to reuse an existing key
 * instead of inventing a near-duplicate — while never showing it either one. So it
 * coined "Küche" beside "Küche & Vorräte" and a second key for a spice rack that
 * already had one; the duplicates had to be cleaned by hand, and that cleanup then
 * destroyed 14 rows (plans/data-loss-2026-09-20.md).
 *
 * The block is deliberately two halves:
 *   - EVERY topic title. Topics are few (62), short, and a duplicate topic is the
 *     expensive kind of duplicate: it carries its own summary and its own
 *     retrieval bucket.
 *   - only the keys that share a word with THIS exchange. The full key list is
 *     ~8 KB per call, and a key can only collide with a fact about the same
 *     subject, so the exchange's own words are the right filter.
 */
const SLOT_STOPWORDS = new Set([
  "der", "die", "das", "und", "aber", "oder", "ich", "nicht", "noch", "mit",
  "für", "von", "auf", "ein", "eine", "einen", "ist", "bin", "war", "habe",
  "hat", "mehr", "kann", "dass", "auch", "schon", "the", "and", "but", "for",
  "with", "that", "this", "have", "has", "was", "were", "are", "you", "your",
  "not", "more", "can", "from", "about", "what", "when", "how", "why",
]);

/** Fold umlauts, so "gewürze" / "gewuerze" / "gewurze" are one token. */
function foldSlot(text: string): string {
  return text
    .toLowerCase()
    .replace(/ä/g, "a")
    .replace(/ö/g, "o")
    .replace(/ü/g, "u")
    .replace(/ß/g, "ss")
    .replace(/ae/g, "a")
    .replace(/oe/g, "o")
    .replace(/ue/g, "u");
}

/** Tokens of an exchange worth matching against slot names. */
export function slotWords(text: string): Set<string> {
  const out = new Set<string>();
  for (const w of foldSlot(text).split(/[^a-z0-9]+/)) {
    if (w.length >= 3 && !SLOT_STOPWORDS.has(w)) out.add(w);
  }
  return out;
}

/**
 * Is a slot about something the exchange mentions? A hit on either side counts
 * ("gewürze" matches the key "gewürze_vorrat"), because slot names are short and
 * often compound. Over-matching is cheap here: a hint line is not a fact.
 */
export function slotMatches(words: Set<string>, ...names: string[]): boolean {
  for (const name of names) {
    for (const token of foldSlot(name).split(/[^a-z0-9]+/)) {
      if (token.length < 3 || SLOT_STOPWORDS.has(token)) continue;
      for (const w of words) {
        if (w === token || token.includes(w) || w.includes(token)) return true;
      }
    }
  }
  return false;
}

const SLOT_BUDGET_CHARS = 3000;
/** How many slots get their CURRENT VALUE printed, and how much of it. */
const SLOT_VALUE_MAX = 12;
const SLOT_VALUE_CHARS = 140;

/**
 * The block handed to the extractor: the topics that exist, and the keys of the
 * facts this exchange could plausibly be updating. Returns "" when the store is
 * empty, so the prompt is unchanged on a fresh install.
 */
export async function slotVocabulary(text: string, maxKeys = 40): Promise<string> {
  const [topics, facts] = await Promise.all([getTopics(), getActiveFacts()]);
  if (topics.length === 0) return "";
  const titleOf = new Map(topics.map((t) => [t.id, t.title]));
  const words = slotWords(text);

  // Keys, grouped by topic, in the store's own order (pinned then newest).
  const byTopic = new Map<string, string[]>();
  let used = 0;
  for (const f of facts) {
    if (used >= maxKeys) break;
    if (!slotMatches(words, f.key)) continue;
    const list = byTopic.get(f.topic_id) ?? [];
    if (list.includes(f.key)) continue;
    list.push(f.key);
    byTopic.set(f.topic_id, list);
    used++;
  }

  const parts: string[] = [
    "EXISTING SLOTS — reuse these. A twin is worse than an imperfect fit: two keys",
    "for one thing split a truth, and two topics for one area split a whole summary.",
    `Topics (${topics.length}), exactly as spelled: ${topics.map((t) => t.title).join(" · ")}`,
    "If the fact you are writing is about one of these areas, use THAT topic title.",
  ];
  if (byTopic.size > 0) {
    const lines = [...byTopic.entries()].map(
      ([id, keys]) => `${titleOf.get(id) ?? "?"} › ${keys.join(", ")}`
    );
    parts.push(`Keys this exchange touches (${used}): ${lines.join("; ")}`);
    parts.push("Use one of those keys verbatim when the subject is the same.");
  } else {
    parts.push("No existing key in the store matches this exchange by name.");
  }

  // AND WHAT THOSE SLOTS SAY NOW (2026-12-25). The block used to carry the KEYS ONLY, so the extractor could
  // reuse a key while having no idea what the value it was about to overwrite contained — and it does not see
  // the exchange's keys, it invents them, so a slot its own words never named stayed invisible too. Measured:
  // he said "damit sind wir bei 5 büchern … die anderen empfehlungen optional", the extractor wrote
  // "5 Bücher fix, darunter Designing Your Life; andere Empfehlungen optional" into the reading stack — and
  // the FIVE TITLES, written two minutes earlier, were superseded and gone. Five days later she listed three
  // books and asked him which two were missing; he had to dictate the stack again.
  //
  // THREE LISTS, in the order the risk shrinks:
  //   1. the slots the exchange NAMES (the key match, already listed above),
  //   2. the ones whose VALUE shares a distinctive word with the exchange ("optional" → the reading stack),
  //   3. THE NEWEST SLOTS, named or not — because "wir sind bei 5 büchern" shares no word with
  //      "Ethical Slut, Radical Candor, …", while the slot he was just talking about IS the newest one.
  // A `regel_…` slot is a standing instruction: its words are everywhere, so it only appears when named.
  const slotId = (f: MemoryFact): string => `${f.topic_id}::${f.key}`;
  const slotHits = (value: string): number => {
    if (words.size === 0) return 0;
    const toks = new Set(
      foldSlot(value)
        .split(/[^a-z0-9]+/)
        .filter((t) => t.length >= 4)
    );
    let n = 0;
    for (const w of words) {
      if (w.length < 4) continue;
      for (const t of toks) {
        if (t === w || t.includes(w) || w.includes(t)) {
          n++;
          break;
        }
      }
    }
    return n;
  };
  const byNewest = (a: MemoryFact, b: MemoryFact): number =>
    String(b.updated_at ?? "").localeCompare(String(a.updated_at ?? ""));
  const valueOrder: MemoryFact[] = [];
  const taken = new Set<string>();
  const take = (f: MemoryFact, quota: number, mark: number[]): void => {
    if (valueOrder.length >= SLOT_VALUE_MAX || mark[0] >= quota || taken.has(slotId(f))) return;
    taken.add(slotId(f));
    mark[0]++;
    valueOrder.push(f);
  };
  // A quota per list: the named ones are already on the keys line, and `slotMatches` is deliberately loose
  // ("a hint line is not a fact"), so without a cap they would fill the whole block and push out the slot the
  // exchange is actually about. Measured: 12 named slots, and the reading stack was not among them.
  const namedQuota = [0];
  const valueQuota = [0];
  const newestQuota = [0];
  if (words.size > 0) {
    for (const f of facts.filter((x) => slotMatches(words, x.key)).sort(byNewest)) take(f, 5, namedQuota);
    const byValue = facts
      .filter((f) => !f.key.startsWith("regel_"))
      .map((f) => ({ f, hits: slotHits(f.value) }))
      .filter((x) => x.hits > 0)
      .sort((a, b) => b.hits - a.hits || byNewest(a.f, b.f));
    for (const { f } of byValue) take(f, 4, valueQuota);
  }
  for (const f of [...facts].filter((x) => !x.key.startsWith("regel_")).sort(byNewest)) {
    take(f, 5, newestQuota);
  }

  if (valueOrder.length) {
    const header =
      `Current values of the slots this exchange touches or that changed most recently — ONE value per slot, ` +
      `and this is what it says NOW. Never replace one with a shorter paraphrase: keep what is still true, and ` +
      `write only what the exchange genuinely changed.`;
    let room = SLOT_BUDGET_CHARS - parts.join("\n").length - header.length - 40;
    const kept: string[] = [];
    for (const f of valueOrder) {
      const line = `- ${f.key}: ${clip(f.value, SLOT_VALUE_CHARS)}`;
      if (line.length > room) break;
      kept.push(line);
      room -= line.length;
    }
    if (kept.length) parts.push(header, ...kept);
  }

  const block = parts.join("\n");
  return block.length <= SLOT_BUDGET_CHARS
    ? block
    : `${block.slice(0, SLOT_BUDGET_CHARS)}\n(truncated)`;
}

// Active AND superseded facts for one topic, so the UI can show what changed.
export async function getFactsIncludingHistory(
  topicId: string
): Promise<MemoryFact[]> {
  try {
    const db = createServiceClient();
    const { data, error } = await db
      .from("memory_facts")
      .select(FACT_COLS)
      .eq("topic_id", topicId)
      .in("status", ["active", "superseded"])
      .order("pinned", { ascending: false })
      .order("updated_at", { ascending: false });
    if (error) throw new Error(error.message);
    return (data ?? []) as MemoryFact[];
  } catch {
    return [];
  }
}

export interface UpsertFactInput {
  topic: string;
  key: string;
  value: string;
  source?: string;
  /** Where it came from: a chat message, journal row or script. */
  source_ref?: string | null;
  /** Defaults to `durable`; `state` facts also get a verify_after date. */
  kind?: FactKind;
  confidence?: number;
  /**
   * Skip the embedding call. Only for values that are never found by similarity search — a register
   * is loaded whole on every turn, so embedding it would cost an API call per fridge edit and return
   * nothing. Everything searchable stays embedded.
   */
  skipEmbedding?: boolean;
  verify_after?: string | null;
  pinned?: boolean;
  /**
   * MAY THIS WRITE REPLACE THE VALUE OF A PINNED FACT? (2026-12-22, his gym session.)
   *
   * Default no: the freeze at the pinned branch below exists so a BACKGROUND writer (the extractor
   * after every turn, a consolidation) can never quietly overwrite something that was pinned on
   * purpose. Only an explicit act on the user's own words — `remember_fact` — passes this, because
   * what he just told her is the newer truth by definition.
   *
   * The failure that made this necessary: chest_press, shoulder_press, cable_tower_triceps_pull and
   * reverse_fly were all pinned (so the weights would always be in context), and every new weight he
   * reported was therefore REFUSED — "3×12 @ 30 kg" survived four turns in which he said 50 kg. He
   * finished a whole push day and every number he gave was dropped while she answered "Aktualisiert".
   */
  supersedePinned?: boolean;
  /**
   * SHORT-TERM (2026-12-23): an ISO instant after which this fact is no longer shown. Omitted = keep
   * whatever the live row had (a long-term fact stays long-term); `null` = make it long-term again.
   * A fact with an expiry is always `kind: state` and never pinned — see expiresFor() for the choices.
   */
  expiresAt?: string | null;
  /**
   * Pre-computed embedding. Callers that write several facts at once (a chat
   * turn can write six) embed them in ONE batched request and pass the vectors
   * in; a caller that passes nothing gets a single best-effort embed here.
   */
  embedding?: number[] | null;
}

/**
 * The text a fact is embedded as. The topic title is part of it because
 * "tofu: none left" is ambiguous until you know the topic is the kitchen.
 */
export function factText(topicTitle: string, key: string, value: string): string {
  return `${topicTitle} :: ${key}: ${value}`;
}

/** Best-effort embed: a failed embedding must never stop a fact being remembered. */
async function safeEmbed(text: string): Promise<number[] | null> {
  try {
    return await embed(text);
  } catch {
    return null;
  }
}

export interface UpsertFactResult {
  fact: MemoryFact | null;
  supersededId: string | null;
  changed: boolean;
}

// The one write path, and the heart of this module: update instead of
// accumulate. Returns the live fact, the id it superseded (if any), and whether
// anything the user cares about actually changed.
export async function upsertFact(
  input: UpsertFactInput
): Promise<UpsertFactResult> {
  const key = input.key.trim().slice(0, 200);
  const value = input.value.trim().slice(0, 2000);
  if (!key || !value) return { fact: null, supersededId: null, changed: false };

  const topic = await getOrCreateTopic(input.topic);
  const db = createServiceClient();
  const now = new Date().toISOString();

  // Read the live fact for this key. key_norm is the generated lower(btrim())
  // column, so matching on it is case-insensitive.
  const { data: live, error: liveErr } = await db
    .from("memory_facts")
    .select(FACT_COLS)
    .eq("topic_id", topic.id)
    .eq("status", "active")
    .eq("key_norm", key.toLowerCase())
    .maybeSingle();
  if (liveErr) throw new Error(liveErr.message);

  // The kind is DERIVED from the key and the value, so it is computed here — before the two paths
  // that must not rewrite a VALUE — and not further down where it used to live.
  //
  // WHY IT MOVED (2026-09-27): a stored classification could outlive the rule that produced it
  // forever. A communication preference was readable as `state` because an older version of the
  // floor saw the date quoted inside its value; when the rule was fixed, the row kept the old label,
  // because "pinned" and "same value" both returned early. A label that no write path can correct is
  // a label the app can only display wrongly.
  let kind: FactKind = inferKind(key, value, input.kind ?? "durable");
  // A SHORT-LIVED FACT IS A STATE FACT (2026-12-23). It cannot be durable (it would outlive its truth) and
  // it cannot be pinned (a pin is for a constraint, and a state fact is never pinned since 2026-12-22).
  const expiresAt = input.expiresAt !== undefined ? input.expiresAt : null;
  if (expiresAt) kind = "state";
  // A standing instruction is PINNED without being asked: see isStandingInstruction. `input.pinned
  // === false` cannot unpin one — a rule that a caller can quietly unpin is the same hole in a
  // smaller place.
  const isRule = isStandingInstruction(key);
  if (isRule && input.pinned !== true) {
    console.log(`  [memory] "${key}" is a standing instruction — pinned so it cannot age out`);
  }

  /**
   * Correct the DERIVED labels of a live fact, without touching its value.
   *
   * Only the two things that are functions of the value are rewritten: the kind, and the re-check
   * date that follows from it. Returns whether anything changed, so the caller can report honestly.
   */
  const relabel = async (row: MemoryFact, next: FactKind): Promise<boolean> => {
    if (row.kind === next) return false;
    const verifyAfter = next === "state" ? defaultVerifyAfter(topic.title, next) : null;
    // A STATE FACT IS NEVER PINNED (2026-12-22). Pinned means "rides in every turn" and that is for a
    // constraint; a measurement that reality keeps moving is the one thing that must not be nailed down.
    // Tonight the nine pinned facts in his Sport topic were gym weights — 3,417 characters of the block
    // in EVERY turn, of which the weights were the part that went stale. A rule keeps its pin: it is
    // pinned against forgetting, not against being true today.
    const unpin = next === "state" && row.pinned && !isStandingInstruction(row.key);
    const { error } = await db
      .from("memory_facts")
      .update({ kind: next, verify_after: verifyAfter, updated_at: now, ...(unpin ? { pinned: false } : {}) })
      .eq("id", row.id);
    if (error) {
      console.log(`  [memory] could not relabel "${row.key}" as ${next}: ${error.message}`);
      return false;
    }
    console.log(`  [memory] relabelled "${row.key}": ${row.kind} → ${next} (the value did not change)`);
    row.kind = next;
    row.verify_after = verifyAfter;
    if (unpin) {
      console.log(`  [memory] unpinned "${row.key}": a state fact is not a constraint`);
      row.pinned = false;
    }
    return true;
  };

  // 6. A pinned live fact is never overwritten — in VALUE. Its derived labels are not a value: they
  // are what the current rule says about it, so they follow the rule.
  //
  // TWO EXCEPTIONS, and both are the same sentence: PINNED IS AGAINST BEING FORGOTTEN, NOT AGAINST
  // BEING UPDATED BY THE PERSON IT BELONGS TO.
  //   · a standing instruction (`regel_…`): if he restates the rule differently, the newer words are
  //     the truth — it falls through to the normal supersede path instead of being frozen.
  //   · an EXPLICIT write (`supersedePinned`, only `remember_fact`): he says "9 reps 50 kg chest
  //     press" and the fact that holds his chest press is pinned — 2026-12-22 the freeze swallowed
  //     that whole push day, four weights, while she answered "Aktualisiert". Everything else pinned
  //     (a diet, a constraint) stays as strict as before for every implicit writer.
  // A REGISTER IS NOT OVERWRITABLE BY A PLAIN WRITE (2026-10-01, found in his morning).
  //
  // In the live store `kuehlschrank` and `vorratsschrank` were ACTIVE as ordinary facts while the
  // register rows sat superseded: the fridge and the pantry had quietly stopped being registers, the
  // register block showed only the freezer, and his "ich hab eingekauft …" failed with "nothing to
  // store". Any other write path — the memory extractor after a chat turn, a remember_fact — replaced
  // a register, because a register was protected only by nobody having tried.
  //
  // The live row now decides, the same way a standing instruction is decided by its key: a register
  // stays a register, and a plain write to one is REFUSED rather than obeyed. Registers are edited
  // with update_register, which passes kind = register and therefore still works.
  if (live && live.kind === "register" && kind !== "register") {
    console.log(
      `  [memory] refused a plain write to the register "${key}": registers are edited with update_register`
    );
    return { fact: live as MemoryFact, supersededId: null, changed: false };
  }

  if (live && live.pinned && !isStandingInstruction(key) && input.supersedePinned !== true) {
    const corrected = await relabel(live as MemoryFact, kind);
    return { fact: live as MemoryFact, supersededId: null, changed: corrected };
  }

  // The same rule, one write earlier: a rule row that exists unpinned gets pinned here rather than
  // waiting for the next time the value changes.
  if (live && isRule) {
    const { error } = await db
      .from("memory_facts")
      .update({ pinned: true, updated_at: now })
      .eq("id", live.id);
    if (error) {
      console.log(`  [memory] could not pin the rule "${key}": ${error.message}`);
    } else {
      console.log(`  [memory] "${key}" was a rule and is now pinned`);
      (live as MemoryFact).pinned = true;
    }
  }

  // 4. Same value → touch updated_at only; a repeat mention must not churn
  // history. The label is still re-derived, for the reason above.
  if (live && (live.value as string).trim() === value) {
    const corrected = await relabel(live as MemoryFact, kind);
    const { data: touched, error } = await db
      .from("memory_facts")
      .update({
        updated_at: now,
        // same words, new expiry: "gilt noch bis heute" is a change even when the value is not
        ...(input.expiresAt !== undefined ? { expires_at: expiresAt } : {}),
      })
      .eq("id", live.id)
      .select(FACT_COLS)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return {
      fact: (touched as MemoryFact) ?? (live as MemoryFact),
      supersededId: null,
      changed: corrected,
    };
  }

  let supersededId: string | null = null;

  if (live) {
    // 5. Supersede FIRST — this frees the partial unique slot for the new row.
    const { error: supErr } = await db
      .from("memory_facts")
      .update({ status: "superseded", updated_at: now })
      .eq("id", live.id);
    if (supErr) throw new Error(supErr.message);
    supersededId = live.id as string;
  }

  // M1: embed on write — but only here, after the "pinned" and "same value"
  // paths have already returned, so a no-op write costs no embedding call. A register opts out: it is
  // never retrieved by similarity, it is injected whole (see registers.ts).
  const embedding = input.skipEmbedding
    ? null
    : (input.embedding ?? (await safeEmbed(factText(topic.title, key, value))));

  // M2: the semantics. A `state` fact gets a re-check date so it can age; a
  // `durable` fact never does.
  // The floor, not the claim. A plan typed `durable` gets no verify date and can never be labelled
  // stale, which is precisely the failure this exists to stop — so the evidence has the last word.
  // (`kind` was computed at the top, before the paths that do not rewrite a value.)
  const verifyAfter =
    input.verify_after !== undefined
      ? input.verify_after
      : defaultVerifyAfter(topic.title, kind);

  // 3 & 5. Insert the new active row.
  const { data: created, error: insErr } = await db
    .from("memory_facts")
    .insert({
      topic_id: topic.id,
      key,
      value,
      status: "active",
      kind,
      // A PIN SURVIVES THE UPDATE (2026-12-22). The row being replaced was pinned because the fact
      // must stay in front of her; superseding it with a new number must not quietly drop that. The
      // caller decides only when it says so explicitly.
      // A STATE FACT IS NEVER PINNED (same day): a measurement that moves cannot ride in every turn —
      // and while the weights were pinned, every update to them was refused by the freeze above. A
      // rule (`regel_…`) is the exception: it is pinned against forgetting, not against being true.
      pinned: isRule ? true : kind !== "state" && (input.pinned ?? live?.pinned ?? false),
      source: input.source ?? null,
      source_ref: input.source_ref ?? null,
      confidence: input.confidence ?? 0.7,
      verify_after: verifyAfter,
      verified_at: new Date().toISOString(),
      // SHORT-TERM (2026-12-23): an explicit expiry wins; without one, a fact that was short-lived stays
      // short-lived when its value is corrected — "today" must not quietly become "forever".
      expires_at: input.expiresAt !== undefined ? expiresAt : (live?.expires_at ?? null),
      embedding,
    })
    .select(FACT_COLS)
    .maybeSingle();
  if (insErr) throw new Error(insErr.message);
  const fact = created as MemoryFact;

  // 5. Link the old row to its replacement (best-effort — the value is already
  // safely superseded and linked by status even if this fails).
  if (supersededId && fact?.id) {
    try {
      const { error } = await db
        .from("memory_facts")
        .update({ superseded_by: fact.id, updated_at: now })
        .eq("id", supersededId);
      if (error) throw new Error(error.message);
    } catch {
      // non-fatal: the supersede already happened
    }
  }

  return { fact, supersededId, changed: true };
}

// --- human-override path ----------------------------------------------------

export async function setFactValueByHand(
  id: string,
  value: string
): Promise<MemoryFact | null> {
  const clean = value.trim().slice(0, 2000);
  if (!clean) return null;
  const db = createServiceClient();
  const { data, error } = await db
    .from("memory_facts")
    .update({ value: clean, updated_at: new Date().toISOString() })
    .eq("id", id)
    .select(FACT_COLS)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data as MemoryFact) ?? null;
}

export async function setFactStatus(
  id: string,
  status: FactStatus
): Promise<MemoryFact | null> {
  const db = createServiceClient();
  const { data, error } = await db
    .from("memory_facts")
    .update({ status, updated_at: new Date().toISOString() })
    .eq("id", id)
    .select(FACT_COLS)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data as MemoryFact) ?? null;
}

export async function setFactPinned(
  id: string,
  pinned: boolean
): Promise<MemoryFact | null> {
  const db = createServiceClient();
  const { data, error } = await db
    .from("memory_facts")
    .update({ pinned, updated_at: new Date().toISOString() })
    .eq("id", id)
    .select(FACT_COLS)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data as MemoryFact) ?? null;
}

// Facts flagged for removal, awaiting a human decision (never deleted here).
export async function getPendingRemovals(): Promise<MemoryFact[]> {
  try {
    const db = createServiceClient();
    const { data, error } = await db
      .from("memory_facts")
      .select(FACT_COLS)
      .eq("status", "pending_removal")
      .order("updated_at", { ascending: false });
    if (error) throw new Error(error.message);
    return (data ?? []) as MemoryFact[];
  } catch {
    return [];
  }
}

// --- curation ---------------------------------------------------------------

const CURATE_SYSTEM = `You maintain a single "topic" note about a person's life from their CURRENT facts. Write ONE short, current, human-readable paragraph in present tense that a coach could read at a glance.

Rules:
- Use ONLY the facts given. Never invent or infer anything not stated.
- Present tense, third person ("They ..." / "Their ..."). 1-3 sentences.
- No bullet lists, no headings, no markdown, no preamble ("Here is ..."). Plain prose only.
- If the facts contradict, trust the most recently updated one.

Return ONLY JSON: {"summary": "..."}`;

// Best-effort LLM rewrite of a topic summary from its ACTIVE facts only.
// Returns null on any failure and leaves the previous summary in place — a
// failed rewrite must never blank a good summary.
export async function curateTopic(topicId: string): Promise<string | null> {
  try {
    const facts = await getActiveFacts(topicId);
    if (!facts.length) return null;

    const factLines = facts
      .map((f) => `- ${f.key}: ${f.value} (updated ${f.updated_at})`)
      .join("\n");

    const res = await llm().chat.completions.create({
      model: MODEL,
      ...LIGHT_REASONING,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: CURATE_SYSTEM },
        { role: "user", content: `Facts:\n${factLines}\n\nWrite the summary (JSON).` },
      ],
    });
    const raw = (res.choices[0].message.content ?? "").trim();
    const summary = (JSON.parse(raw) as { summary?: string }).summary?.trim();
    if (!summary) return null;

    const db = createServiceClient();
    const now = new Date().toISOString();
    const { error } = await db
      .from("memory_topics")
      .update({ summary, summary_updated_at: now, updated_at: now })
      .eq("id", topicId);
    if (error) throw new Error(error.message);
    return summary;
  } catch {
    return null;
  }
}

// --- prompt context ---------------------------------------------------------

// Compact markdown for the assistant's prompt, in the same "##"-section style as
// buildAssistantContext. One line per topic with its summary, then its facts as
// "- key: value" (pinned marked). Returns "" when there is nothing to say.
export async function formatForContext(opts?: {
  maxTopics?: number;
  maxFactsPerTopic?: number;
}): Promise<string> {
  const maxTopics = opts?.maxTopics ?? 8;
  const maxFactsPerTopic = opts?.maxFactsPerTopic ?? 12;
  try {
    const topics = await getTopics();
    if (!topics.length) return "";
    // Registers are excluded here: they are injected separately and in FULL (see registers.ts), so
    // including them in this dump would print the fridge twice and pay for its characters twice.
    const facts = (await getActiveFacts()).filter((f) => f.kind !== "register");
    if (!facts.length) return "";

    const byTopic = new Map<string, MemoryFact[]>();
    for (const f of facts) {
      const list = byTopic.get(f.topic_id) ?? [];
      list.push(f);
      byTopic.set(f.topic_id, list);
    }

    const blocks: string[] = [];
    for (const t of topics.slice(0, maxTopics)) {
      const list = (byTopic.get(t.id) ?? []).slice(0, maxFactsPerTopic);
      if (!list.length) continue;
      const header = t.summary ? `### ${t.title} — ${t.summary}` : `### ${t.title}`;
      const lines = list.map(
        (f) => `- ${f.key}: ${f.value}${f.pinned ? " [pinned]" : ""}`
      );
      blocks.push([header, ...lines].join("\n"));
    }
    if (!blocks.length) return "";
    return `## Living memory (maintained facts)\n\n${blocks.join("\n\n")}`;
  } catch {
    return "";
  }
}

// --- retrieval (M1) ---------------------------------------------------------
//
// THE PROBLEM THIS SOLVES. formatForContext() dumps every fact it has: 8,470
// characters of memory inside a 16,870-character coach prompt, facts included
// because they exist rather than because the conversation needs them. At the same
// time the prompt was missing things, because the free-text store was read as an
// arbitrary "newest 60" window. Bigger and less informed at once.
//
// So: rank by meaning (embedding similarity) against what the user just asked,
// always include a floor that cannot be missed, and fit an explicit budget.

/** Default size of the retrieved block, in characters. */
export const MEMORY_BUDGET_CHARS = 2600;

/**
 * How much of a fact's VALUE the retrieved block shows.
 *
 * THE MEASURED REASON (2026-09-30): with 688 active facts the block held TEN facts and was already
 * full at 2,603 of 2,600 characters, because several values are whole paragraphs. Those ten were the
 * floor — so a fact that actually MATCHED the question could not get in, and the block was spending
 * its entire budget on the least relevant part of its own guarantee. Compaction shrinks the store;
 * this makes the block pay for slots instead of prose. The full value stays one list_memory call away,
 * and the slot plus its current value is what the turn needs to know it exists and to ask.
 */
export const FACT_VALUE_CHARS = 160;

/**
 * How much of a topic's summary the retrieved block carries. The summary is a paragraph for review_memory;
 * in the 2,600-character block it is a headline. Measured (2026-12-18): three summaries of 400-650
 * characters took ~1,100 of the block, which is how the topic the search ranked 0.60 lost to the one ranked
 * 0.62. The full text is still there for review_memory.
 */
const SUMMARY_CHARS = 220;

/** One line, at most `max` characters. The block is a list of SLOTS, not a document. */
function clip(text: string, max: number): string {
  const one = text.replace(/\s+/g, " ").trim();
  return one.length <= max ? one : `${one.slice(0, max).trimEnd()}…`;
}

/** Pinned facts, plus the newest few, are ALWAYS present — see retrieveMemory. */
const FLOOR_RECENT = 10;

/**
 * What a floored fact's RECENCY is worth when the block is ordered (0-1, the same
 * scale as cosine similarity).
 *
 * The floor guarantees inclusion but used to win the whole block, which broke
 * both ways once the store grew: the recent-but-unrelated topics ate the budget
 * (a fact the search ranked #1 never got in), and once that was fixed by ordering
 * on similarity alone, the opposite would have happened — a fact written a minute
 * ago has no similarity to anything, so a flood of weak matches (0.26 and up,
 * measured) would push it out, and check 3 of memory-retrieval-test exists to
 * stop exactly that. 0.4 is deliberately between the two: a recent fact counts as
 * a GOOD match, a strong match (0.5+) still beats it, noise does not.
 */
const FLOOR_SIM = 0.4;

/** One topic may not flood the block: at most this many of its facts get in. */
const MAX_PER_TOPIC = 3;

/** Cosine floor for a match. Permissive on purpose: the budget culls, not this. */
const MATCH_THRESHOLD = 0.15;

/**
 * From here up a hit is "what he is asking about" rather than "related" — the ASK lane of the block
 * (2026-12-18). Measured on his own messages: "okay ich seh gleich denise wieder. brief mich" had 15 hits
 * at ≥0.45 (top: treffen_denise 0.60, nachhilfe_feier 0.58), while "hey" peaked at 0.32 and a question
 * about Estonian tax law at 0.23. Below it the block falls back on the floor (fresh, pinned).
 */
const STRONG_MATCH = 0.45;

export interface RetrievedMemory {
  block: string;
  /** How many facts the block actually carries. */
  facts: number;
  chars: number;
  /** True when retrieval failed and the full dump was used instead. */
  usedFallback: boolean;
}

interface RankedFact {
  id: string;
  topic_id: string;
  key: string;
  value: string;
  kind?: FactKind;
  pinned: boolean;
  verify_after?: string | null;
  /** When the fact was last written. Rendered as an age so old notes are not
   *  presented as current reality. */
  updated_at?: string | null;
  similarity: number;
}

/**
 * Active facts that are past their verify date — the pantry fact that still says
 * "none left" three weeks later. They are NOT removed: the prompt labels them and
 * the brief offers to re-confirm, because a fact the coach knows is shaky beats a
 * fact that quietly disappeared.
 */
export async function staleFacts(limit = 20): Promise<MemoryFact[]> {
  try {
    const db = createServiceClient();
    const { data, error } = await db
      .from("memory_facts")
      .select(FACT_COLS)
      .eq("status", "active")
      .not("verify_after", "is", null)
      .lt("verify_after", new Date().toISOString())
      .order("verify_after", { ascending: true })
      .limit(limit);
    if (error) throw new Error(error.message);
    return (data ?? []) as MemoryFact[];
  } catch {
    return [];
  }
}

/** The embedding search itself. Throws — retrieveMemory decides what to do. */
async function matchFacts(intent: string, limit: number): Promise<RankedFact[]> {
  const db = createServiceClient();
  const queryEmbedding = await embed(intent);
  const { data, error } = await db.rpc("match_memory_facts", {
    query_embedding: queryEmbedding,
    match_count: limit,
    match_threshold: MATCH_THRESHOLD,
  });
  if (error) throw new Error(error.message);
  // KEEP the similarity the RPC computed. This used to be flattened to 0 for
  // every match, which was harmless while the floor sorted first anyway — and
  // became the actual bug once the block was ordered by similarity: every real
  // match looked equally worthless, so the floor's recency won the whole budget
  // and the best match for the intent (0.61, ranked #1 by the search) was cut.
  // Two rounds of "fixing the ordering" changed nothing until this line was read.
  return ((data ?? []) as {
    id: string;
    topic_id: string;
    key: string;
    value: string;
    kind: FactKind;
    pinned: boolean;
    verify_after: string | null;
    updated_at: string | null;
    similarity: number;
  }[]).map((f) => ({ ...f, similarity: Number(f.similarity) || 0 }));
}

/**
 * What Nova should know RIGHT NOW, for one intent (normally the user's message).
 *
 * Three properties matter more than the ranking itself:
 *  1. A FLOOR that cannot be missed. Pinned facts and the most recently updated
 *     ones are always included, so a fact written a minute ago is never invisible
 *     merely because nothing has asked about it yet.
 *  2. ONE TOPIC CANNOT FLOOD. Facts are capped per topic after ranking, so a
 *     kitchen with 40 facts does not crowd out everything else.
 *  3. IT NEVER GOES BLIND. If embeddings or the RPC are unavailable, the full
 *     dump is used and `usedFallback` says so. Retrieval is an optimisation, and
 *     an optimisation must not be a dependency.
 */
export async function retrieveMemory(
  intent: string,
  opts: { budgetChars?: number; maxFacts?: number; matchLimit?: number } = {}
): Promise<RetrievedMemory> {
  const budget = opts.budgetChars ?? MEMORY_BUDGET_CHARS;
  const maxFacts = opts.maxFacts ?? 30;
  try {
    const [matched, recent, topics] = await Promise.all([
      intent.trim() ? matchFacts(intent, opts.matchLimit ?? 40) : Promise.resolve([]),
      // Registers are NOT part of retrieval: they are injected whole on every turn (registers.ts).
      // Leaving them in here was a real defect — a register value is hundreds of characters and always
      // "recent", so it took the budget the newest ordinary facts needed, and the fridge arrived twice.
      getActiveFacts().then((all) => all.filter((f) => f.kind !== "register")),
      getTopics(),
    ]);

    // EXPIRED SHORT-LIVED FACTS STAY OUT (2026-12-23): `recent` comes from getActiveFacts(), which already
    // drops them — so its ids are the whole live set, and a semantic RPC hit on an expired row must not
    // slip back into the prompt through the back door.
    const liveIds = new Set(recent.map((f) => f.id));
    const matchedLive = matched.filter((m) => liveIds.has(m.id));

    const titleOf = new Map(topics.map((t) => [t.id, t.title]));
    const summaryOf = new Map(topics.map((t) => [t.id, t.summary]));
    const summaryWrittenOf = new Map(
      topics.map((t) => [t.id, t.summary_updated_at])
    );

    // THE NEWEST, not "the first ten rows" (2026-12-18). `recent` arrives sorted pinned-first (getActiveFacts),
    // so `slice(0, FLOOR_RECENT)` was ten PINNED facts — the floor never held a fact written a second ago at
    // all, which is exactly what memory-retrieval-test check 3 has been saying: a brand-new fact had no path
    // into the prompt unless something matched it.
    const newest = [...recent]
      .sort((a, b) => (b.updated_at ?? "").localeCompare(a.updated_at ?? ""))
      .slice(0, FLOOR_RECENT);

    const floor: RankedFact[] = recent
      .filter((f) => f.pinned)
      .concat(newest)
      .map((f) => ({
        id: f.id,
        topic_id: f.topic_id,
        key: f.key,
        value: f.value,
        kind: f.kind,
        pinned: f.pinned,
        verify_after: f.verify_after,
        updated_at: f.updated_at,
        // Recency is worth FLOOR_SIM in the ordering, not 0 and not everything.
        similarity: FLOOR_SIM,
      }));

    // Dedupe (a floor entry may also be a match — the floor copy carries pinned),
    // then ORDER. This used to keep the floor in front wholesale, and because the
    // budget is spent in THIS order that turned out to be a real bug once the
    // store grew: with 649 facts the floor's recent-but-unrelated topics filled
    // all 2600 chars, and a fact the embedding search ranked NUMBER ONE (0.61
    // similarity, the pinecone-flour probe) never got a slot in the block. So the
    // floor is a guarantee of INCLUSION, not of priority:
    //   1. pinned — a hard constraint must never lose its place;
    //   2. strongest semantic match for this intent;
    //   3. the rest of the floor as recency filler (similarity 0, therefore last).
    // Array.sort is stable, so equal similarities keep their order: the floor's
    // newest-first sequence, then the RPC's similarity ranking.
    // Dedupe by id, keeping the strongest similarity of the two copies: a floored
    // fact that the search ALSO ranked highly must keep its real score, or the
    // floor's 0.4 would demote it below weaker matches.
    // WHAT THE SEARCH ACTUALLY SAID (2026-12-18, the Denise briefing).
    //
    // `byId` is the union of two pools: the FLOOR (pinned + the newest ten, similarity 0.4 by construction)
    // and the RPC's hits. Sorting all of it "pinned first" was written when pinned meant eight rules; the
    // store has 39 pinned facts now, and they took BOTH the 30-fact working list and the whole block: for
    // "okay ich seh gleich denise wieder. brief mich" the block was 2,366 characters of three rule topics,
    // while the search had ranked `treffen_denise` at 0.60 and the Denise topic at 0.58 — none of it reached
    // the prompt. The same starvation is why memory-retrieval-test has been red.
    //
    // So the block is now built in four lanes, each with a ceiling of the budget, spent in this order:
    //   1. ASK    — a hit at ≥ STRONG_MATCH: what he is talking about, strongest first;
    //   2. FRESH  — said or changed in the last two days ("what I just told you");
    //   3. PINNED — the standing rules;
    //   4. rest   — recency/similarity filler with what is left.
    // A lane may not take more than its share, so a verbose match cannot starve the rules and 39 pinned
    // facts cannot starve the thing he asked about.
    const trueSim = new Map<string, number>();
    for (const f of matchedLive) trueSim.set(f.id, f.similarity);

    const byId = new Map<string, RankedFact>();
    for (const f of floor) byId.set(f.id, { ...f });
    for (const f of matchedLive) {
      const prev = byId.get(f.id);
      if (prev) prev.similarity = Math.max(prev.similarity, f.similarity);
      else byId.set(f.id, f);
    }

    const recentCut = Date.now() - 2 * 864e5;
    type Lane = "ask" | "fresh" | "pinned" | "rest";
    const LANE_ORDER: Record<Lane, number> = { ask: 0, fresh: 1, pinned: 2, rest: 3 };
    /** How much of the block the ASK lane may take before the lanes behind it get their turn. */
    const ASK_SHARE = 0.65;
    const laneOf = (f: RankedFact): Lane => {
      const sim = trueSim.get(f.id);
      if (sim !== undefined && sim >= STRONG_MATCH) return "ask";
      if (f.updated_at && Date.parse(f.updated_at) >= recentCut) return "fresh";
      if (f.pinned) return "pinned";
      return "rest";
    };

    const ranked = [...byId.values()].sort((a, b) => {
      const la = LANE_ORDER[laneOf(a)];
      const lb = LANE_ORDER[laneOf(b)];
      if (la !== lb) return la - lb;
      // Inside ASK: the strongest match first. Elsewhere: pinned, then similarity, then newest — the old order.
      if (la === 0) return (trueSim.get(b.id) ?? 0) - (trueSim.get(a.id) ?? 0);
      return (
        (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) ||
        b.similarity - a.similarity ||
        (b.updated_at ?? "").localeCompare(a.updated_at ?? "")
      );
    });

    // THE CAP IS PER TOPIC AND PER LANE (2026-12-24). It used to be per topic alone, and a busy topic with three
    // fresher facts then evicted its OWN pinned rules — the very thing "pinned" promises cannot happen.
    // Measured: after today's gym session Sport held ~10 facts from the last two days; the pinned `chest_press`
    // fell behind three of them and was NOT in the block for "10 reps 55 kg chest press" (verified: the block
    // was 2,262 chars and contained no `chest_press`), so the model had no key to reuse and invented
    // `brustpresse` — a twin key for an exercise he already owns (eval case gym-new-weight went red on exactly
    // that). Letting pinned bypass the cap outright was tried first and is wrong the other way: a topic with
    // eleven pinned rules (Zusammenarbeit mit dem Assistenten) then blew the 2,600-char budget and the block
    // collapsed to 869 chars with two topics in it. So the ceiling stays — one ticket per LANE per topic:
    // a topic may contribute up to MAX_PER_TOPIC fresh things AND up to MAX_PER_TOPIC standing rules, and no
    // lane can starve another. Inside a lane a pinned fact still sorts first, so it wins its topic's ticket.
    const perTopic = new Map<string, number>();
    const kept: RankedFact[] = [];
    for (const f of ranked) {
      const laneKey = `${laneOf(f)}:${f.topic_id}`;
      const n = perTopic.get(laneKey) ?? 0;
      if (n >= MAX_PER_TOPIC) continue;
      perTopic.set(laneKey, n + 1);
      kept.push(f);
      if (kept.length >= maxFacts) break;
    }
    if (!kept.length) return { block: "", facts: 0, chars: 0, usedFallback: false };

    const byTopic = new Map<string, RankedFact[]>();
    for (const f of kept) {
      const list = byTopic.get(f.topic_id) ?? [];
      list.push(f);
      byTopic.set(f.topic_id, list);
    }

    // Build every chunk first — it is just text — then choose, so the cap is measured against what the
    // budget has actually spent rather than guessed.
    const chunkOf = new Map<string, string>();
    for (const [topicId, list] of byTopic) {
      const title = titleOf.get(topicId) ?? "Other";
      const rawSummary = summaryOf.get(topicId) ?? "";
      const summary =
        rawSummary.length > SUMMARY_CHARS
          ? `${rawSummary.slice(0, SUMMARY_CHARS).replace(/\s+\S*$/, "")}…`
          : rawSummary;
      // A summary is a paragraph, so it carries no date of its own unless we
      // give it one — and a stale summary reads like current truth ("planning a
      // Linsen-Dal as their next dish" five days after the Dal was cooked).
      const summaryAge = ageLabel(summaryWrittenOf.get(topicId) ?? null);
      chunkOf.set(
        topicId,
        [
          summary
            ? `### ${title}${summaryAge ? ` (summary written ${summaryAge})` : ""} — ${summary}`
            : `### ${title}`,
          ...list.map((f) => {
            // LABEL, never hide. Two markers, and the difference matters: [stale]
            // means past its verify date, so ask rather than assert; (5d) means it
            // was last confirmed five days ago, so a pantry/stock note is a
            // snapshot. Both are SHORT because this is the tightest text in the
            // system — the long wording ("last confirmed 5 days ago") pushed the
            // block over budget and cost the oldest topic its slot. The legend is in
            // the system prompt, paid for once instead of per fact.
            const age = ageDays(f.updated_at);
            const marks =
              (f.pinned ? " [pinned]" : "") +
              (isStale(f) ? " [stale]" : age ? ` (${age})` : "");
            return `- ${f.key}: ${clip(f.value, FACT_VALUE_CHARS)}${marks}`;
          }),
        ].join("\n")
      );
    }

    const chunks: string[] = [];
    const chosen = new Set<string>();
    const deferred: string[] = [];
    const askCap = Math.floor(budget * ASK_SHARE);
    let chars = 0;
    let askChars = 0;
    for (const [topicId] of byTopic) {
      const chunk = chunkOf.get(topicId) ?? "";
      const ask = laneOf(byTopic.get(topicId)![0]) === "ask";
      // The ASK lane may not take the whole block: the rules and what just happened keep a seat.
      if (ask && chunks.length && askChars + chunk.length > askCap) {
        deferred.push(topicId);
        continue;
      }
      // Always keep at least one topic, even if it alone exceeds the budget: an
      // empty memory block is worse than a long one.
      if (chars + chunk.length > budget && chunks.length) break;
      chunks.push(chunk);
      chosen.add(topicId);
      chars += chunk.length;
      if (ask) askChars += chunk.length;
    }
    // What the cap deferred is not discarded — it is re-offered before the block closes, in the same order.
    for (const topicId of deferred) {
      if (chosen.has(topicId)) continue;
      const chunk = chunkOf.get(topicId) ?? "";
      if (chars + chunk.length > budget) continue;
      chunks.push(chunk);
      chosen.add(topicId);
      chars += chunk.length;
    }
    if (!chunks.length) return { block: "", facts: 0, chars: 0, usedFallback: false };

    // No legend here: the markers are defined once in the system prompt. This
    // block is the tightest text in the system and is paid for on every turn,
    // and a four-line header repeated on every turn bought exactly one thing —
    // a broken budget.
    const block = `## What Nova knows about the user (retrieved for this moment)\n\n${chunks.join("\n\n")}`;
    return { block, facts: kept.length, chars: block.length, usedFallback: false };
  } catch {
    const block = await formatForContext().catch(() => "");
    return { block, facts: 0, chars: block.length, usedFallback: block.length > 0 };
  }
}

// --- backfill ---------------------------------------------------------------

/**
 * Give every active fact an embedding. Idempotent and batched (one request per
 * batch, not per fact); safe to re-run after any interruption, because it only
 * ever reads facts that have no embedding yet. Facts written from now on are
 * embedded at write time — this is for the ones that already existed.
 */
export async function backfillFactEmbeddings(
  opts: { batch?: number; dryRun?: boolean } = {}
): Promise<{ embedded: number; failed: number; remaining: number }> {
  const batch = Math.max(1, Math.min(64, opts.batch ?? 32));
  const db = createServiceClient();

  const missing = async (): Promise<number> => {
    const { count } = await db
      .from("memory_facts")
      .select("id", { count: "exact", head: true })
      .eq("status", "active")
      .is("embedding", null);
    return count ?? 0;
  };

  if (opts.dryRun) {
    return { embedded: 0, failed: 0, remaining: await missing() };
  }

  const topics = await getTopics();
  const titleOf = new Map(topics.map((t) => [t.id, t.title]));

  let embedded = 0;
  let failed = 0;
  for (;;) {
    const { data, error } = await db
      .from("memory_facts")
      .select("id,topic_id,key,value")
      .eq("status", "active")
      .is("embedding", null)
      .limit(batch);
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as {
      id: string;
      topic_id: string;
      key: string;
      value: string;
    }[];
    if (!rows.length) break;

    let vectors: (number[] | null)[] = [];
    try {
      vectors = await embedMany(
        rows.map((r) => factText(titleOf.get(r.topic_id) ?? "General", r.key, r.value))
      );
    } catch {
      // One failed batch must not abort the whole backfill: the next loop
      // iteration re-reads the same rows, so a persistent failure would spin.
      failed += rows.length;
      break;
    }

    for (let i = 0; i < rows.length; i++) {
      const vector = vectors[i];
      if (!vector) {
        failed++;
        continue;
      }
      const { error: upErr } = await db
        .from("memory_facts")
        .update({ embedding: vector })
        .eq("id", rows[i].id);
      if (upErr) failed++;
      else embedded++;
    }
  }

  return { embedded, failed, remaining: await missing() };
}
