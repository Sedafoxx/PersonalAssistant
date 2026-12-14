// THE ROLE RADAR — three professional items a day, and the sentence that says why (2026-12-12).
//
// His ask, verbatim: "ich brauch den feed jedenfalls so nicht mehr. ich brauch mehr den beruflichen kontext."
// That is not a tuning request on the existing feed: that feed is a GOAL feed by design (see RANK_SYSTEM and
// NEWS_CAP_PER_DAY in ./feed) — it asks "which of his active goals does this move him toward?" and keeps news
// out. Professional news answers a different question ("what changed in his field that affects his work?"), so
// it gets its own question, its own scale and its own output instead of being forced through a goal rubric
// where it would always lose to "active goal" items and the two-item news cap.
//
// WHAT IT DELIBERATELY IS NOT:
//   · not a stream — THREE items a day, and if only two deserve it, two are stored;
//   · not a summary service — every item carries one sentence about the CONSEQUENCE for his role. A briefing
//     of headlines is a feed; the sentence is the whole product;
//   · not a scraper — the sources are Tavily's news search and the keyless HN/arXiv sweep the feed already
//     pays for. HTML scraping is a maintenance tax that buys nothing here (measured decision, not taste):
//     every relevant professional signal in his field arrives as a dated article somewhere.
//
// Fixed facts about his role live in ROLE and ROLE_QUERIES below. They are plain constants on purpose: a
// profile table would be a second place to keep in sync, and when his role changes he edits six lines here.

import { searchAiNews } from "./feed-sources";
import { fetchGoogleNews, fetchNamedFeeds, type FeedItem } from "./news-rss";
import { logicalDay } from "./dates";
// NO TOP-LEVEL IMPORT OF ./llm OR ./supabase (2026-12-12): `./llm` reaches `./tool-events`, which builds a
// Supabase client at module load and throws when the env is missing. The pure half of this file (URL
// normalisation, dedupe, selection, parsing) has to be importable with no env at all — the test does exactly
// that — so both clients are imported inside the two functions that need them.

/**
 * HIS ROLE, as he stated it (2026-12-12). Everything in the briefing is measured against this line, so it is
 * the first thing to change when the job does. Kept in one sentence per fact, because the model uses it
 * verbatim and a paragraph of adjectives only makes the scoring vaguer.
 */
export const ROLE =
  "DIMI ist Technical/AI Product Owner bei VTU in Wien (09:00–17:00, oft im Stehen). Er treibt dort die " +
  "KI-Themen als KI-Champion: das Programm ist firmenweit angekündigt, er ist aber noch nicht registriert und " +
  "kann keine Stunden buchen — das ist gerade seine offene Baustelle. Er baut abends mit Vibe-Coding eigene " +
  "Sachen (fortgeschritten), will bei VTU ein Open-Source-Thema aufsetzen und will strategischer arbeiten: " +
  "mehr Wirkung auf die Ziele anderer, nicht mehr eigener Output. Er liest auf dem Weg in die Arbeit und " +
  "abends im Bett, also müssen Beiträge kurz genug für eine U-Bahn-Fahrt sein. Deutsch und Englisch, oft " +
  "gemischt. Offen für Head-of-AI- und Product-Owner-Rollen in Wien oder remote in der EU.";

/**
 * ── DER ROLLENWEG IST ERLAUBT, ABER SPARSAM (2026-12-13) ───────────────────────────────────────────────────
 *
 * His own note left this open: "offen: nur Fachbereich oder auch Rollenweg CEO/CIO/CTO". The answer that fits
 * what the app has already proven: BOTH, but separated. The craft is the daily briefing; the ladder is worth
 * ONE item, and only when it says something about the role — not a job ad. Two "Head of Product" ads once filled
 * a whole day (2026-12-13) and made the briefing look like a job board, which is why ROLE_TAG_CAP is 1.
 */
export const LADDER = "CEO/CIO/CTO";

/** What the radar searches for. Six queries a day, so one Tavily call each — the budget the feed already pays. */
// REWRITTEN AFTER THE FIRST LIVE RUNS (2026-12-12/13): the first six read like SEO phrases ("Pflichten
// Unternehmen Umsetzung") and the news search answered accordingly — vendor landing pages, job boards, and one
// Instagram post. These read like a headline search instead, which is what a news index is good at. The job
// question stays, deliberately as ONE query: one opportunity a day is a nudge, five is a job feed.
export const ROLE_QUERIES = [
  // Craft first: these are the questions his job asks every week.
  "AI product management agents",
  "enterprise AI adoption strategy",
  "AI governance compliance product team",
  "EU AI Act implementation",
  "KI Regulierung Österreich",
  // The ladder, deliberately narrow (see LADDER): what the roles are, not which ones are open today.
  "Head of AI role responsibilities",
  "CIO CTO AI transformation interview",
];

export const MAX_ITEMS = 3;
export const MAX_PER_TAG = 2;
/**
 * A BRIEFING IS NOT A BLOG ROLL (2026-12-14, measured): the first scheduled day kept two posts from
 * simonwillison.net — two of three slots for one personal blog, because both scored 4 and nothing in here
 * looked at the house. The tag cap could not catch it (different tags, same author). One house, one slot;
 * with three items a day, diversity IS the briefing. (Not to be confused with the discovery-side
 * MAX_PER_OUTLET = 4, which only limits how many candidates one feed may send to the scorer.)
 */
export const MAX_PER_HOUSE = 1;
/**
 * A BRIEFING IS NOT A JOB FEED (2026-12-13, measured): the first persisted day kept two job ads out of two
 * items, because an AI-focused "Head of Product" scores 4 by his own rule and there were two of them. He is open
 * to roles, so one belongs in a briefing; three would make this a job board with a news column.
 */
const ROLE_TAG_CAP = 1;
export const MIN_SCORE = 4;
const WHY_MAX = 160;
/** Shorter than this and the sentence cannot carry a consequence — see chooseTop. */
const WHY_MIN = 40;
const LOOKBACK_DAYS = 14;

export type RoleTag = "register" | "tooling" | "industry" | "role" | "research";
const TAGS: RoleTag[] = ["register", "tooling", "industry", "role", "research"];

export interface RoleCandidate {
  url: string;
  url_norm: string;
  title: string;
  outlet: string | null;
  published_at: string | null;
  summary: string | null;
}

export interface ScoredRole extends RoleCandidate {
  score: number;
  tag: RoleTag;
  why: string;
}

export interface RoleItem {
  rank: number;
  title: string;
  url: string;
  outlet: string | null;
  published_at: string | null;
  why: string;
  tag: string | null;
  score: number;
}

// ── PURE ──────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * One canonical URL, one candidate. Strips the scheme, the `www.`, the tracking parameters and the trailing
 * slash — the three ways the same article arrives twice from two different search queries. Pure.
 */
export function urlNorm(raw: string): string {
  const text = String(raw ?? "").trim();
  if (!text) return "";
  try {
    const u = new URL(text);
    const host = u.hostname.replace(/^www\./i, "").toLowerCase();
    const keep = [...u.searchParams.entries()]
      .filter(([k]) => !/^(utm_|fbclid|gclid|ref|source|campaign)/i.test(k))
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${k}=${v}`)
      .join("&");
    const path = u.pathname.replace(/\/+$/, "");
    return `${host}${path}${keep ? `?${keep}` : ""}`.toLowerCase();
  } catch {
    return text.toLowerCase();
  }
}

/** "https://www.heise.de/x" → "heise.de". The briefing says where it came from, not who syndicated it. */
export function outletOf(raw: string): string | null {
  try {
    return new URL(String(raw)).hostname.replace(/^www\./i, "").toLowerCase() || null;
  } catch {
    return null;
  }
}

export function titleTokens(title: string): string[] {
  return String(title ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9äöüß\s]/gi, " ")
    .split(/\s+/)
    .filter((t) => t.length > 2);
}

/** Jaccard over the title's words. 0..1. Pure. */
export function titleOverlap(a: string, b: string): number {
  const ta = new Set(titleTokens(a));
  const tb = new Set(titleTokens(b));
  if (!ta.size || !tb.size) return 0;
  let shared = 0;
  for (const t of ta) if (tb.has(t)) shared++;
  return shared / (ta.size + tb.size - shared);
}

/**
 * Drop the same story arriving twice — by canonical URL, and by a title that says the same thing in other
 * words (0.55 is the threshold the feed uses for the same job in `feed.ts`). Newest wins when the URLs differ,
 * because a re-report of a two-week-old story is not today's news. Pure.
 */
export function dedupeCandidates(list: RoleCandidate[], maxTitleOverlap = 0.55): RoleCandidate[] {
  const byUrl = new Map<string, RoleCandidate>();
  for (const c of list) {
    if (!c.url_norm || !c.title) continue;
    const existing = byUrl.get(c.url_norm);
    if (!existing) {
      byUrl.set(c.url_norm, c);
      continue;
    }
    const newer = (c.published_at ?? "") > (existing.published_at ?? "");
    if (newer) byUrl.set(c.url_norm, c);
  }
  const kept: RoleCandidate[] = [];
  for (const c of byUrl.values()) {
    if (kept.some((k) => titleOverlap(k.title, c.title) >= maxTitleOverlap)) continue;
    kept.push(c);
  }
  return kept;
}

/** A `why` that restates the headline is the failure this feature exists to avoid — so it is clipped, not trusted. Pure. */
export function clipWhy(raw: string, max = WHY_MAX): string {
  const text = String(raw ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^["'„]|["'“”]$/g, "");
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > 40 ? cut.slice(0, lastSpace) : cut).replace(/[,;:]$/, "")}…`;
}

export function tagOf(raw: unknown): RoleTag {
  const text = String(raw ?? "").trim().toLowerCase();
  return (TAGS.find((t) => t === text) ?? "industry") as RoleTag;
}

/**
 * The day's three, from the scored list. Highest score first, never more than two of one kind (three
 * regulation items is a topic page, not a briefing), and a floor: an item scoring below MIN_SCORE is not
 * stored at all — a thin day is a real answer. Pure.
 */
export function chooseTop(scored: ScoredRole[], max = MAX_ITEMS, perTag = MAX_PER_TAG, perHouse = MAX_PER_HOUSE): ScoredRole[] {
  // A "why" THAT DOES NOT ADDRESS HIM IS NOT A REASON (2026-12-12, measured): the second live run stored
  // "EU AI Act Frist betrifft deine KI-Governance." — 44 characters that restate the topic and would fit any
  // reader. So the sentence must be long enough to carry a consequence AND name him. Two cheap, pure rules,
  // enforced here instead of hoped for in the prompt.
  const usable = scored
    .filter((s) => s.score >= MIN_SCORE && s.why.trim().length >= WHY_MIN)
    .filter((s) => /\b(du|dich|dir|dein|deine|deiner|deinem|deines)\b/i.test(s.why))
    .sort((a, b) => b.score - a.score || (b.published_at ?? "").localeCompare(a.published_at ?? ""));
  const chosen: ScoredRole[] = [];
  const perKind = new Map<string, number>();
  const perHouseCount = new Map<string, number>();
  for (const s of usable) {
    if (chosen.length >= max) break;
    const count = perKind.get(s.tag) ?? 0;
    const cap = s.tag === "role" ? ROLE_TAG_CAP : perTag;
    if (count >= cap) continue;
    // An unknown house is never capped: two nulls are not "the same outlet".
    const house = s.outlet ?? "";
    if (house && (perHouseCount.get(house) ?? 0) >= perHouse) continue;
    perKind.set(s.tag, count + 1);
    if (house) perHouseCount.set(house, (perHouseCount.get(house) ?? 0) + 1);
    chosen.push(s);
  }
  return chosen;
}

/**
 * The model's reply, parsed defensively: `{"items":[{"i":1,"score":4,"tag":"register","why":"…"}]}`. A malformed
 * row is skipped rather than throwing — this runs unattended at 06:30, and one bad index must not cost the
 * whole briefing. Pure, so the shape can be tested without a model call.
 */
export function parseScoreReply(raw: string, count: number): { i: number; score: number; tag: RoleTag; why: string }[] {
  const text = String(raw ?? "");
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.slice(start, end + 1));
  } catch {
    return [];
  }
  const items = (parsed as { items?: unknown })?.items;
  if (!Array.isArray(items)) return [];
  const out: { i: number; score: number; tag: RoleTag; why: string }[] = [];
  for (const row of items) {
    const r = row as Record<string, unknown>;
    const i = Number(r?.i);
    const score = Number(r?.score);
    if (!Number.isInteger(i) || i < 1 || i > count) continue;
    if (!Number.isFinite(score)) continue;
    const why = clipWhy(String(r?.why ?? ""));
    if (!why) continue;
    out.push({ i, score: Math.max(1, Math.min(5, Math.round(score))), tag: tagOf(r?.tag), why });
  }
  return out;
}

// ── THE WORK ─────────────────────────────────────────────────────────────────────────────────────────────

function daysAgoIso(day: string, days: number): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

/** Search both source families and fold them into one deduped list, newest first. */
/**
 * SOCIAL POSTS ARE NOT A BRIEFING (2026-12-12, measured on the first live run): the keyless sweep brings HN,
 * arXiv and Bluesky posts, and the one item that survived the score floor was a Bluesky post with a truncated
 * title and a bsky.app link — technically "AI tooling", practically noise. The feed may read posts; a briefing
 * for his role quotes something an editor stood behind. arXiv stays: a paper is dated, titled and attributable.
 */
const NOT_A_BRIEFING =
  /(^|\.)(bsky\.app|twitter\.com|x\.com|linkedin\.com|reddit\.com|news\.ycombinator\.com|instagram\.com|facebook\.com|tiktok\.com|threads\.net|pinterest\.[a-z]+)$/i;

/**
 * How many arXiv candidates may reach the scorer. Measured on the first live run: 14 of 29 candidates were
 * papers, because one keyless sweep returns dozens while six news searches return a handful — the briefing was
 * being decided by arXiv's posting schedule rather than by what happened in his field.
 */
const MAX_RESEARCH = 8;
/** How many items one outlet may contribute to one morning. See discoverRoleCandidates. */
const MAX_PER_OUTLET = 4;
/** How many non-research candidates reach the scorer at all. */
const MAX_CANDIDATES = 40;

/**
 * THE OUTLETS THAT PUBLISH EVERYTHING (2026-12-13, seen in the first mix with the real feeds): derStandard and
 * diePresse are worth reading for his field, but their feeds carry the whole country — and thirty scorer slots
 * went to a shooting in Floridsdorf, the mayor of Cannes and a Musikverein review, all correctly rated 1/5. So
 * from THESE two outlets only items that name AI at all are kept; the specialist feeds are not filtered, because
 * heise or euractiv do not publish the police report in the first place.
 */
const GENERAL_NEWS = /(^|\.)(derstandard\.at|diepresse\.com)$/i;
const ROLE_TOPIC =
  /(^|\W)(ki|künstliche intelligenz|ai|ai[- ]act|regulierung|regulatorik|governance|compliance|agenten?|copilot|chatgpt|openai|anthropic|claude|gemini|llm|sprachmodell|machine learning|automatisierung|digitalisierung|produktmanagement)(\W|$)/i;

export async function discoverRoleCandidates(day = logicalDay()): Promise<RoleCandidate[]> {
  const floor = daysAgoIso(day, LOOKBACK_DAYS);
  // TAVILY IS GONE (2026-12-13, his question and then the measurement): searching through a paid API returned
  // 35 unique candidates for six queries where our own feeds returned 383 — and the feeds come with the
  // publisher's name, a direct link and, for nine of eleven, a picture. So the radar now reads:
  //   · eleven named publisher feeds (checked one by one in scripts/_probe-feeds.ts),
  //   · Google News RSS per query, free and broad, even though its links are redirects,
  //   · and the keyless HN/arXiv/Bluesky sweep, which is the only place a paper can come from.
  // No key, no per-search cost, and one fewer dependency that can change its terms.
  const [named, googlePages, aiNews] = await Promise.all([
    fetchNamedFeeds().catch(() => []),
    Promise.all(ROLE_QUERIES.map((q) => fetchGoogleNews(q).catch(() => []))),
    searchAiNews("", { includeArxiv: true }).catch(() => []),
  ]);

  // ONE SHAPE FROM HERE ON (2026-12-13, and this bug cost a whole live run): feed items carry `link`, search
  // candidates carry `url`. Mixing them meant every RSS and Google item arrived with `url: undefined` and was
  // skipped — the run reported "discovered: 8", all of them arXiv, and the honest-looking consequence was an
  // empty briefing. The mapping is explicit for exactly that reason.
  const fromFeed = (i: FeedItem) => ({
    url: i.link,
    title: i.title,
    published_at: i.published_at,
    summary: i.summary,
    outlet_url: i.outlet_url,
  });
  const candidates = [
    ...named.map(fromFeed),
    ...googlePages.flat().map(fromFeed),
    ...aiNews.map((c) => ({
      url: c.url,
      title: c.title,
      published_at: c.published_at ?? null,
      summary: c.summary ?? null,
      outlet_url: null as string | null,
    })),
  ];

  const all: RoleCandidate[] = [];
  for (const c of candidates) {
    const url = String(c.url ?? "");
    const title = String(c.title ?? "").trim();
    if (!url || !title) continue;
    // RSS ITEMS CARRY THE PUBLISHER, NOT THE HOST OF THE LINK: a Google News item's link points at
    // news.google.com, and `outletOf()` would read that as the source — every RSS story would be filed under
    // Google. `<source url>` names the publisher's own home, so that host wins when there is one.
    const host = outletOf(c.outlet_url ?? "") ?? outletOf(url);
    if (NOT_A_BRIEFING.test(host ?? "")) continue;
    const published = c.published_at ?? null;
    // A dated article older than the lookback is not today's signal. Undated ones are kept — many news
    // results carry no date, and dropping them would empty the list on some days.
    if (published && published.slice(0, 10) < floor) continue;
    if (GENERAL_NEWS.test(host ?? "") && !ROLE_TOPIC.test(`${title} ${c.summary ?? ""}`)) continue;
    all.push({
      url,
      url_norm: urlNorm(url),
      title,
      outlet: host,
      published_at: published,
      summary: c.summary ?? null,
    });
  }
  const deduped = dedupeCandidates(all).sort((a, b) => (b.published_at ?? "").localeCompare(a.published_at ?? ""));

  // THE SWEEPS ARE NOT THE SAME SIZE (2026-12-12, measured): six news searches return a handful of dated
  // articles while one keyless sweep returns dozens of arXiv papers, so a plain "newest 30" was 14 papers out of
  // 29 candidates — the briefing was being decided by arXiv's posting schedule. Papers are kept, capped, and the
  // news that matters is not crowded out by them.
  const research = deduped.filter((c) => /(^|\.)arxiv\.org$/i.test(c.outlet ?? ""));
  const other = deduped.filter((c) => !/(^|\.)arxiv\.org$/i.test(c.outlet ?? ""));

  // NO SINGLE HOUSE MAY FILL THE BRIEFING (2026-12-13, after the RSS source went live): heise publishes 153
  // items a day and Google answers 400, so "the newest 30" was mostly one newsroom — a briefing that only ever
  // quotes heise is not a briefing. Four per outlet, forty in total, then arXiv on top.
  const perOutlet = new Map<string, number>();
  const picked: RoleCandidate[] = [];
  for (const c of other) {
    const key = c.outlet ?? "?";
    const count = perOutlet.get(key) ?? 0;
    if (count >= MAX_PER_OUTLET) continue;
    perOutlet.set(key, count + 1);
    picked.push(c);
    if (picked.length >= MAX_CANDIDATES) break;
  }
  return [...picked, ...research.slice(0, MAX_RESEARCH)];
}

const SCORE_SYSTEM = `Du bist Nova, die Assistentin von DIMI. Es geht NICHT um seine Ziele, sondern um seinen Beruf.

Seine Rolle: ${ROLE}

Du bekommst Kandidaten (Nummer, Titel, Quelle, Datum, Auszug). Bewerte JEDEN von 1 bis 5 danach, was er für seine ROLLE in den nächsten Wochen bedeutet:
Die Skala, mit dem Satz, den du ihm sagen würdest:
- 5 = "Das musst du heute wissen": eine Frist, eine Entscheidung, ein Werkzeug, das seine Arbeit wirklich verändert.
- 4 = "Gut, dass du das gesehen hast": es hat eine Folge für ihn, aber nichts brennt.
- 3 = "Nice to know": fachlich interessant, keine Folge für ihn.
- 1-2 = Rauschen.

RAUSCHEN, ausdrücklich (2026-12-12, an drei Live-Läufen kalibriert — in beide Richtungen falsch bewertet):
- Werbeseiten: "… Software | …", "… as a Service", "Lösung für …", "Preise anfragen". Ein Briefing zitiert etwas,
  das jemand berichtet oder entschieden hat, nicht etwas, das jemand verkaufen will.
- Stellenanzeigen NUR, wenn sie zu ihm passen (AI Product Owner / Head of AI, Wien oder remote EU, mit
  Produktverantwortung). Eine Stelle in Graz oder eine Endoscopy-Produktmanager-Rolle ist Rauschen.
- Aufzählungen ohne Inhalt, Ankündigungen ohne Datum und ohne Folge, Paper ohne Bezug zu Produktarbeit.
- ABER: eine redaktionelle Liste mit konkreten Namen ("6 AI Tools for Product Managers: …") ist KEINE Werbung —
  sie kann eine 3 oder 4 sein, wenn die Werkzeuge seine Arbeit betreffen.

Regeln für "why" — das ist der wichtigste Teil:
- EIN Satz, zweite Person, höchstens 140 Zeichen.
- Er nennt die FOLGE für ihn, nicht den Inhalt. Gut: "Betrifft deine KI-Champion-Rolle: ab August gelten die Pflichten auch für dich." Wertlos: "Der Artikel beschreibt neue Regeln."
- Nichts erfinden: was nicht in Titel oder Auszug steht, behauptest du nicht. Keine Zahlen, keine Fristen, die dort nicht stehen.

"tag" ist eins von: register (Regulierung/Recht), tooling (Werkzeug/Produkt für Produktarbeit), industry (Firmen/Markt in seinem Feld), role (Rollen, Gehalt, Hiring), research (Paper/Studie).

Antworte NUR mit JSON, ohne Erklärung: {"items":[{"i":1,"score":4,"tag":"register","why":"..."}]}`;

/** One model call for the whole list: cheaper and more consistent than scoring item by item. */
export async function scoreRoleCandidates(
  candidates: RoleCandidate[],
  cap = 30
): Promise<ScoredRole[]> {
  const { LLM_MODEL, LIGHT_REASONING, llmClient, outputLimit, sampling } = await import("./llm");
  const list = candidates.slice(0, cap);
  if (!list.length) return [];
  const body = list
    .map((c, idx) => {
      const when = c.published_at ? String(c.published_at).slice(0, 10) : "ohne Datum";
      const excerpt = (c.summary ?? "").replace(/\s+/g, " ").slice(0, 260);
      return `${idx + 1}. ${c.title}\n   Quelle: ${c.outlet ?? "?"} · ${when}\n   ${excerpt}`;
    })
    .join("\n");

  // THE BUDGET IS NOT THE ANSWER (2026-12-11/12, the affirmation lesson): on a reasoning model most of
  // `max_tokens` goes to thinking, and 30 candidates to judge is a long think. Scoring is also the one place
  // where deliberation buys nothing — the rubric is four lines and the judgement is per headline — so it runs
  // with LIGHT_REASONING and a budget three times what the JSON needs. The first live run kept 0 items with
  // 4000 tokens; the warning below is what made that visible instead of looking like "a quiet day".
  const ask = (budget: number) =>
    llmClient().chat.completions.create({
      model: LLM_MODEL,
      ...sampling(0),
      ...LIGHT_REASONING,
      ...outputLimit(budget),
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: SCORE_SYSTEM },
        { role: "user", content: `Kandidaten:\n\n${body}` },
      ],
    });

  // 8,000 TOKENS WERE NOT ENOUGH (2026-12-13, measured with the RSS source): 30 candidates came back as
  // `finish=stop` with 7,731 completion tokens, ALL of them reasoning, and not one character of JSON. The budget
  // is thinking, not answering, so it is raised AND retried — a quietly empty scoring call looks exactly like
  // "a quiet day", which is the failure this code exists to be honest about.
  let res = await ask(16000);
  let raw = res.choices[0]?.message?.content ?? "";
  let scored = parseScoreReply(raw, list.length);
  if (!scored.length && list.length) {
    const usage = (res.usage ?? {}) as {
      completion_tokens?: number;
      completion_tokens_details?: { reasoning_tokens?: number };
    };
    console.warn(
      `  [role-radar] scoring returned nothing usable (finish=${res.choices[0]?.finish_reason ?? "?"} ` +
        `chars=${raw.length} reasoning=${usage.completion_tokens_details?.reasoning_tokens ?? "?"}/` +
        `${usage.completion_tokens ?? "?"}) — retrying once with double the budget`
    );
    res = await ask(32000);
    raw = res.choices[0]?.message?.content ?? "";
    scored = parseScoreReply(raw, list.length);
    if (!scored.length) {
      console.warn(
        `  [role-radar] scoring produced NOTHING twice — nothing scored, nothing stored. ` +
          `first 200: ${raw.replace(/\s+/g, " ").slice(0, 200)}`
      );
    }
  }
  return scored.map((s) => {
    const c = list[s.i - 1];
    return { ...c, score: s.score, tag: s.tag, why: s.why };
  });
}

export interface RoleRadarRefresh {
  day: string;
  scanned: number;
  scored: number;
  stored: number;
  items: RoleItem[];
}

/** Discover → score → keep the best three → replace that day's rows. Idempotent per day. */
export async function refreshRoleRadar(day = logicalDay()): Promise<RoleRadarRefresh> {
  const { createServiceClient } = await import("./supabase");
  const db = createServiceClient();
  const candidates = await discoverRoleCandidates(day);
  const scored = await scoreRoleCandidates(candidates);
  const chosen = chooseTop(scored);

  // One briefing per day: a second run replaces it rather than stacking a fourth item on top.
  const { error: delError } = await db.from("role_news").delete().eq("day", day);
  if (delError) throw new Error(`could not clear ${day}: ${delError.message}`);

  const rows = chosen.map((c, idx) => ({
    day,
    rank: idx + 1,
    title: c.title,
    url: c.url,
    url_norm: c.url_norm,
    outlet: c.outlet,
    published_at: c.published_at,
    why: c.why,
    tag: c.tag,
    score: c.score,
  }));
  if (rows.length) {
    const { error } = await db.from("role_news").insert(rows);
    if (error) throw new Error(`could not store the briefing: ${error.message}`);
  }

  console.log(
    `  [role-radar] ${day}: scanned ${candidates.length}, scored ${scored.length}, kept ${rows.length}` +
      (rows.length < MAX_ITEMS ? " (a thin day is a real answer — nothing was padded)" : "")
  );
  return {
    day,
    scanned: candidates.length,
    scored: scored.length,
    stored: rows.length,
    items: rows.map((r) => ({
      rank: r.rank,
      title: r.title,
      url: r.url,
      outlet: r.outlet,
      published_at: r.published_at,
      why: r.why,
      tag: r.tag,
      score: r.score,
    })),
  };
}

export interface RoleRadar {
  /** The day these items belong to — NOT necessarily the day asked for. */
  day: string;
  isToday: boolean;
  items: RoleItem[];
}

/**
 * Today's briefing, or the most recent one if today's run has not happened yet (a cron that failed, or a
 * morning before 06:30). The date travels with the items so the UI can say "von gestern" instead of passing
 * old news off as today's — the same rule the week block follows.
 */
export async function getRoleRadar(day = logicalDay()): Promise<RoleRadar> {
  const { createServiceClient } = await import("./supabase");
  const db = createServiceClient();
  const { data: today, error } = await db
    .from("role_news")
    .select("day,rank,title,url,outlet,published_at,why,tag,score")
    .eq("day", day)
    .order("rank", { ascending: true })
    .limit(MAX_ITEMS);
  if (error) throw new Error(error.message);
  if (today?.length) {
    return { day, isToday: true, items: today as RoleItem[] };
  }

  const { data: latest } = await db
    .from("role_news")
    .select("day,rank,title,url,outlet,published_at,why,tag,score")
    .lt("day", day)
    .order("day", { ascending: false })
    .order("rank", { ascending: true })
    .limit(MAX_ITEMS);
  const rows = (latest ?? []) as RoleItem[];
  const latestDay = rows[0] ? String((rows[0] as unknown as { day: string }).day) : "";
  return {
    day: latestDay ? latestDay.slice(0, 10) : day,
    isToday: false,
    items: latestDay ? rows.filter((r) => String((r as unknown as { day: string }).day).slice(0, 10) === latestDay.slice(0, 10)) : [],
  };
}

/** The three lines Nova reads in her own context, so "was gibt es Neues?" is answerable in the chat. */
export async function roleRadarLine(day = logicalDay()): Promise<string> {
  try {
    const radar = await getRoleRadar(day);
    if (!radar.items.length) return "";
    const when = radar.isToday ? "heute" : `vom ${radar.day}`;
    const lines = radar.items
      .map((i) => `- ${i.title} (${i.outlet ?? "?"}${i.published_at ? `, ${String(i.published_at).slice(0, 10)}` : ""}) — ${i.why} [${i.url}]`)
      .join("\n");
    return `## Berufs-Radar (${when}, die drei Dinge für seine Rolle)\n${lines}`;
  } catch {
    return "";
  }
}
