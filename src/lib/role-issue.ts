// THE WEEKLY ISSUE — his magazine (2026-12-13).
//
// His words: "ich dachte eher an ein schön designten feed, also so wie als wär ich auf einer Website oder so …
// das ist quasi meine Zeitschrift und ich scrolle die Beiträge durch und manche sind kurz und manche haben
// bilder … Sonntag abend … der Radar soll schauen was in den letzten 7 Tagen passiert ist und was schönes
// darstellen."
//
// SO THIS IS NOT A FEED WITH A DATE ON IT. A magazine is FINISHED: one cover line, one lead story, two or three
// short pieces, an end. What makes it feel finished is that a machine decided what is NOT in it — six of the
// week's fifteen items never make it, and that is the product. The raw material stays in `role_news` (the daily
// radar), so the issue never has to re-search the internet and the two can always be compared.
//
// THREE THINGS DONE HERE THAT A SUMMARY WOULD NOT DO:
//   1. STORIES, NOT LINKS. The same news from three outlets is one story with three sources — otherwise the
//      issue reads like the week's link list, which is exactly what he is replacing.
//   2. LENGTH IS ASSIGNED. One lead gets 80–140 words and a picture; the rest get two or three sentences.
//      Left to itself a model gives every item a paragraph, and eight equal paragraphs are a list again.
//   3. A THIN WEEK IS ALLOWED TO BE THIN. A quiet week says so in the dek instead of being padded with the
//      third-best item of a field he does not work in.
//
// The picture is the article's own `og:image`, fetched once for the lead only. No generated imagery: a
// briefing that looks like a stock-photo catalogue loses the credibility it exists to have.

import { weekMonday, logicalDay } from "./dates";

export interface IssueItem {
  headline: string;
  body: string;
  url: string;
  outlet: string | null;
  published_at: string | null;
  /** No article text could be read (paywall, JS-only page). It stays a note, never the lead. */
  paywalled?: boolean;
}

export interface IssueSection {
  name: string;
  items: IssueItem[];
}

export interface IssueLead extends IssueItem {
  image: string | null;
}

export interface IssueSource {
  headline: string;
  url: string;
  outlet: string | null;
}

/**
 * THE EXTRAS (2026-12-16, his ask: "mach dieses magazin länger. probier ein paar mehr dinge aus und soo und ich
 * kann dir dann feedback geben was ich mehr mag und was weniger. overall ist es mir jedenfalls zu kurz").
 *
 * Five small forms that a magazine has and a briefing does not, each grounded in the week's own excerpts:
 *   briefs  — the stories too small for a piece, one or two sentences each, WITH their link
 *   callout — "Zahl der Woche": the number that appeared in the material, and why it matters
 *   quote   — a sentence VERBATIM from an excerpt (checked, see groundedIn)
 *   term    — one term from the field, explained so he can use it in a meeting
 *   tryThis — one thing he could actually do this week
 * All optional: a thin week leaves them empty rather than padding them.
 */
export interface IssueBrief {
  headline: string;
  body: string;
  url: string;
  outlet: string | null;
}

export interface IssueCallout {
  label: string;
  text: string;
}

export interface IssueQuote {
  text: string;
  source: string | null;
}

export interface IssueTerm {
  name: string;
  text: string;
}

export interface IssueExtras {
  briefs: IssueBrief[];
  callout: IssueCallout | null;
  quote: IssueQuote | null;
  term: IssueTerm | null;
  tryThis: string | null;
}

export interface RoleIssue {
  weekStart: string;
  title: string;
  dek: string | null;
  lead: IssueLead;
  sections: IssueSection[];
  closing: string | null;
  greeting: string | null;
  sources: IssueSource[];
  extras: IssueExtras | null;
  itemCount: number;
  createdAt: string;
}

/** One stored radar item, as the issue reads it. */
interface RadarRow {
  day: string;
  rank: number;
  title: string;
  url: string;
  outlet: string | null;
  published_at: string | null;
  why: string;
  tag: string | null;
  score: number;
}

/** A story: one headline's worth of news, with every outlet that carried it. */
export interface Story {
  title: string;
  why: string;
  tag: string | null;
  score: number;
  sources: { url: string; outlet: string | null; published_at: string | null }[];
}

/** Google News links are redirect pages: they open, but no picture can be read from them. Pure. */
export function isDirectLink(url: string): boolean {
  return /^https?:\/\//i.test(url) && !/news\.google\.com/i.test(url);
}

const SHELF_LIMIT = 8;

// ── PURE ──────────────────────────────────────────────────────────────────────────────────────────────────

function words(text: string): Set<string> {
  return new Set(
    String(text ?? "")
      .toLowerCase()
      .replace(/[^a-z0-9äöüß\s]/gi, " ")
      .split(/\s+/)
      .filter((w) => w.length > 3)
  );
}

/**
 * How much two headlines are about the same thing: Jaccard over their longer words. Pure.
 * The same threshold the radar uses for near-duplicate titles (0.45), because the same story arriving through
 * two queries is the same failure in both places.
 */
export function storyOverlap(a: string, b: string): number {
  const wa = words(a);
  const wb = words(b);
  if (!wa.size || !wb.size) return 0;
  let shared = 0;
  for (const w of wa) if (wb.has(w)) shared++;
  return shared / (wa.size + wb.size - shared);
}

/**
 * The week's radar items as STORIES. Highest scoring member decides the headline and the tag; every member
 * becomes a source. Ordered by score, then by how many outlets carried it — a story three outlets reported is
 * a bigger story than the same score from one. Pure.
 */
export function groupStories(rows: RadarRow[], threshold = 0.45): Story[] {
  const stories: Story[] = [];
  for (const row of rows) {
    const match = stories.find((s) => storyOverlap(s.title, row.title) >= threshold);
    if (match) {
      if (!match.sources.some((src) => src.url === row.url)) {
        match.sources.push({ url: row.url, outlet: row.outlet, published_at: row.published_at });
      }
      if (row.score > match.score) {
        match.score = row.score;
        match.title = row.title;
        match.tag = row.tag;
        match.why = row.why;
      }
      continue;
    }
    stories.push({
      title: row.title,
      why: row.why,
      tag: row.tag,
      score: row.score,
      sources: [{ url: row.url, outlet: row.outlet, published_at: row.published_at }],
    });
  }
  // A STORY WITH A REAL LINK BEATS A REDIRECT AT THE SAME SCORE (2026-12-13): the lead gets the picture, and a
  // news.google.com link cannot give one. So among equals, the one whose source is a publisher page goes first —
  // which is how a heise/euractiv item ends up as the cover story instead of a title that only links onward.
  const direct = (s: Story): number => s.sources.filter((src) => isDirectLink(src.url)).length;
  return stories.sort(
    (a, b) => b.score - a.score || direct(b) - direct(a) || b.sources.length - a.sources.length
  );
}

/** 1-based indexes into the story list, so the model never has to re-type a URL. Pure. */
export function renderStories(stories: Story[], texts: (string | null)[] = []): string {
  return stories
    .map((s, idx) => {
      const outlets = s.sources.map((src) => `${src.outlet ?? "?"}${src.published_at ? `, ${String(src.published_at).slice(0, 10)}` : ""}`);
      // THE ARTICLE ITSELF, not just its headline (2026-12-13, his report: "die artikel sind schon viel zu kurz
      // also ich lerne praktisch nix daraus"). A briefing can only be as deep as what the writer read, and until
      // now that was a title and one sentence.
      const excerpt = texts[idx] ? `\n   Auszug aus dem Artikel: ${texts[idx]!.slice(0, 1800)}` : "\n   Auszug: nicht lesbar (nur Titel und Einordnung)";
      return (
        `${idx + 1}. ${s.title}\n   Ressort: ${s.tag ?? "?"} · Score ${s.score}/5 · ${outlets.join(" + ")}\n` +
        `   Warum es im Radar stand: ${s.why}${excerpt}`
      );
    })
    .join("\n\n");
}

export interface ParsedIssue {
  title: string;
  dek: string | null;
  lead: { i: number; headline: string; body: string };
  sections: { name: string; items: { i: number; headline: string; body: string }[] }[];
  extras: {
    briefs: { i: number; headline: string; body: string }[];
    callout: IssueCallout | null;
    quote: IssueQuote | null;
    term: IssueTerm | null;
    tryThis: string | null;
  };
  closing: string | null;
  greeting: string | null;
}

function tokensOf(s: string): string[] {
  return String(s ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9äöüß]+/gi, " ")
    .split(/\s+/)
    .filter(Boolean);
}

/**
 * IS THE QUOTE REAL? (2026-12-16) A magazine quotes its sources, and a model that is asked for a quote will
 * happily compose a plausible one. So a "Zitat" only survives if a run of five consecutive words of it actually
 * occurs in one of the excerpts we handed over — verbatim, in the source's own words. Anything else (a paraphrase,
 * a translation, an invention) becomes null instead of printed. Pure.
 */
export function groundedIn(sentence: string, sources: (string | null)[]): boolean {
  const q = tokensOf(sentence);
  if (q.length < 5) return false;
  const haystacks = sources.filter((s): s is string => !!s).map((s) => tokensOf(s).join(" "));
  if (haystacks.length === 0) return false;
  for (let i = 0; i + 5 <= q.length; i++) {
    const gram = q.slice(i, i + 5).join(" ");
    if (haystacks.some((h) => h.includes(gram))) return true;
  }
  return false;
}

/** Reading extras back from the database: anything unexpected becomes an empty module, never a crash. */
export function normalizeExtras(raw: unknown): IssueExtras | null {
  if (!raw || typeof raw !== "object") return null;
  const e = raw as Record<string, unknown>;
  const briefs = Array.isArray(e.briefs)
    ? (e.briefs as IssueBrief[]).filter((b) => b && typeof b.headline === "string" && typeof b.body === "string")
    : [];
  const c = e.callout as IssueCallout | null | undefined;
  const q = e.quote as IssueQuote | null | undefined;
  const t = e.term as IssueTerm | null | undefined;
  return {
    briefs,
    callout: c && typeof c.text === "string" ? { label: String(c.label ?? ""), text: c.text } : null,
    quote: q && typeof q.text === "string" ? { text: q.text, source: q.source ?? null } : null,
    term: t && typeof t.text === "string" && typeof t.name === "string" ? { name: t.name, text: t.text } : null,
    tryThis: typeof e.tryThis === "string" && e.tryThis.trim() ? e.tryThis : null,
  };
}

function clip(text: unknown, max: number): string {
  return String(text ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

/**
 * THE PARAGRAPH BREAKS WERE BEING DELETED BY US (2026-12-13, found by asking the database why a 1,382-character
 * lead had zero line breaks): `clip()` collapses ALL whitespace into single spaces, so the `\n\n` the model wrote
 * was gone by the time the issue was stored — the prompt was being obedient and the code was throwing it away.
 * This one keeps newlines, collapses only spaces and runs of blank lines, and never exceeds the cap.
 */
export function clipProse(raw: unknown, max = 4000): string {
  const text = String(raw ?? "")
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .split("\n")
    .map((line) => line.trim())
    .join("\n")
    .trim();
  return text.length <= max ? text : text.slice(0, max);
}

/**
 * …and when it STILL comes back as one block, break it at sentence boundaries rather than printing 1,400 characters
 * as a wall. Formatting only — not one word is added. Pure.
 */
export function toParagraphs(text: string, max = 3): string {
  const t = String(text ?? "");
  if (t.includes("\n") || t.length < 300) return t;
  const sentences = t.match(/[^.!?]+[.!?]+["'»”)]?|\S[^.!?]*$/g)?.map((s) => s.trim()).filter(Boolean) ?? [t];
  if (sentences.length <= 1) return t;
  const groups = Math.min(max, sentences.length);
  const per = Math.ceil(sentences.length / groups);
  const out: string[] = [];
  for (let i = 0; i < sentences.length; i += per) out.push(sentences.slice(i, i + per).join(" "));
  return out.join("\n\n");
}

/**
 * The model's reply, defensively. Anything pointing at a story that does not exist is dropped rather than
 * guessed, and an issue without a lead is no issue — the caller writes nothing rather than half a magazine.
 * Pure, so the shape is testable without a model call.
 */
export function parseIssueReply(raw: string, storyCount: number): ParsedIssue | null {
  const text = String(raw ?? "");
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
  const obj = parsed as Record<string, unknown>;
  const leadRaw = obj?.lead as Record<string, unknown> | undefined;
  const leadIndex = Number(leadRaw?.i);
  if (!leadRaw || !Number.isInteger(leadIndex) || leadIndex < 1 || leadIndex > storyCount) return null;
  // THE FLOOR MOVED WITH THE DEPTH (2026-12-13, his report: "die artikel sind schon viel zu kurz also ich lerne
  // praktisch nix daraus"): a lead that cannot reach 400 characters is a headline with a sentence attached, which
  // is exactly what he was complaining about. The ceiling moved with it.
  const leadBody = toParagraphs(clipProse(leadRaw?.body, 6000));
  if (leadBody.length < 400) return null;

  // `used`: ONE STORY, ONE PLACE IN THE WHOLE ISSUE (the prompt already said so; now the parser enforces it, so
  // the same item cannot appear as a piece, a brief and a source line at once).
  const used = new Set<number>([leadIndex]);
  const sections: ParsedIssue["sections"] = [];
  for (const section of Array.isArray(obj?.sections) ? (obj.sections as unknown[]) : []) {
    const s = section as Record<string, unknown>;
    const name = clip(s?.name, 40);
    if (!name) continue;
    const items: ParsedIssue["sections"][number]["items"] = [];
    for (const item of Array.isArray(s?.items) ? (s.items as unknown[]) : []) {
      const it = item as Record<string, unknown>;
      const i = Number(it?.i);
      if (!Number.isInteger(i) || i < 1 || i > storyCount || used.has(i)) continue;
      const body = clipProse(it?.body, 2400);
      const headline = clip(it?.headline, 160);
      if (!body || !headline) continue;
      used.add(i);
      items.push({ i, headline, body });
    }
    if (items.length) sections.push({ name, items });
  }

  // THE EXTRAS (2026-12-16, "probier ein paar mehr dinge aus"). Every one is optional, every one is dropped when
  // it is junk — a missing module is invisible, a malformed one costs the whole issue.
  const exRaw = (obj?.extras ?? {}) as Record<string, unknown>;
  const briefs: ParsedIssue["extras"]["briefs"] = [];
  for (const b of Array.isArray(exRaw?.briefs) ? (exRaw.briefs as unknown[]) : []) {
    const it = b as Record<string, unknown>;
    const i = Number(it?.i);
    if (!Number.isInteger(i) || i < 1 || i > storyCount || used.has(i)) continue;
    const headline = clip(it?.headline, 120);
    const body = clipProse(it?.body, 600);
    if (!headline || body.length < 30) continue;
    used.add(i);
    briefs.push({ i, headline, body });
  }
  const calloutRaw = exRaw?.callout as Record<string, unknown> | undefined;
  const calloutLabel = clip(calloutRaw?.label, 40);
  const calloutText = clip(calloutRaw?.text, 300);
  const callout: IssueCallout | null =
    calloutLabel && calloutText.length >= 20 ? { label: calloutLabel, text: calloutText } : null;
  const quoteRaw = exRaw?.quote as Record<string, unknown> | undefined;
  const quoteText = clipProse(quoteRaw?.text, 400);
  const quote: IssueQuote | null =
    quoteText.length >= 30 ? { text: quoteText, source: clip(quoteRaw?.source, 80) || null } : null;
  const termRaw = exRaw?.term as Record<string, unknown> | undefined;
  const termName = clip(termRaw?.name, 60);
  const termText = clipProse(termRaw?.text, 800);
  const term: IssueTerm | null = termName && termText.length >= 40 ? { name: termName, text: termText } : null;
  const tryText = clipProse(exRaw?.tryThis, 700);
  const tryThis = tryText.length >= 40 ? tryText : null;

  return {
    title: clip(obj?.title, 90) || "Die Woche",
    dek: clip(obj?.dek, 220) || null,
    lead: { i: leadIndex, headline: clip(leadRaw?.headline, 160) || "", body: leadBody },
    sections: sections.slice(0, 4),
    extras: { briefs: briefs.slice(0, 5), callout, quote, term, tryThis },
    closing: clip(obj?.closing, 700) || null,
    greeting: clip(obj?.greeting, 320) || null,
  };
}

/** Current issue and the shelf beneath it — one query, no "is it current" guessing in the UI. Pure. */
export function splitIssues<T extends { weekStart: string }>(
  rows: T[],
  currentWeek: string
): { current: T | null; shelf: T[] } {
  const sorted = [...rows].sort((a, b) => b.weekStart.localeCompare(a.weekStart));
  const current = sorted.find((r) => r.weekStart === currentWeek) ?? sorted[0] ?? null;
  const shelf = sorted.filter((r) => r !== current).slice(0, SHELF_LIMIT);
  return { current, shelf };
}

/** The 7 days an issue covers, Monday to Sunday. Pure. */
export function issueWindow(weekStart: string): { from: string; to: string } {
  const monday = weekMonday(weekStart);
  const from = new Date(`${monday}T12:00:00Z`);
  const to = new Date(from);
  to.setUTCDate(to.getUTCDate() + 6);
  return { from: monday, to: to.toISOString().slice(0, 10) };
}

// ── THE WORK ─────────────────────────────────────────────────────────────────────────────────────────────

const ISSUE_SYSTEM = `Du machst DIMIs Wochenzeitschrift über sein BERUFSLEBEN. Er ist AI/Technical Product Owner bei VTU in Wien, treibt dort die KI-Themen als KI-Champion, will strategischer arbeiten und ist offen für Head-of-AI-Rollen.

Du bekommst die Storys der Woche (Nummer, Titel, Ressort, Score, Quellen, warum sie im Radar standen, und einen AUSZUG AUS DEM ARTIKEL). Daraus machst du EIN Heft, aus dem er etwas LERNT — ein Magazin mit einem langen Aufmacher, längeren Beiträgen und ein paar festen kleinen Formen.

- "title": der Titel des Hefts, höchstens 60 Zeichen, konkret statt dramatisch ("Was diese Woche wirklich gilt").
- "dek": ein Satz unter dem Titel: was diese Woche ausmacht. Höchstens 200 Zeichen.
- "lead": DER Aufmacher — die Story, die ihn diese Woche am meisten betrifft. 500 bis 700 Wörter, in VIER bis FÜNF Absätzen, im JSON-String getrennt durch \\n\\n (echte Zeilenumbrüche, keine Leerzeichen):
   1. WAS PASSIERT IST: die konkreten Fakten aus dem Auszug, mit den Zahlen, Fristen, Namen und Beispielen, die dort stehen.
   2. DAS DETAIL: das eine Beispiel, die eine Zahl oder der eine Satz, an dem man die Sache versteht — erzählt, nicht aufgezählt.
   3. WAS ES FÜR SEINE ROLLE BEDEUTET: was das für einen AI Product Owner bei VTU ändert, der das KI-Champion-Programm aufbauen soll.
   4. WAS ER TUN KANN: zwei bis drei konkrete Schritte für diese Woche, jeder in einem Satz.
  Feld "i" ist die Nummer der Story.
- "sections": bis zu 4 Ressorts ("Regulierung", "Werkzeuge", "Markt & Rollen", "Forschung"). Pro Ressort 1 bis 3 Beiträge mit 120 bis 200 Wörtern: was es ist (mit einem konkreten Detail aus dem Auszug) und was es für ihn heisst. Feld "i" ist die Story-Nummer; eine Story darf NUR EINMAL im ganzen Heft vorkommen (auch nicht als Kurzmeldung).
- "extras": die kleinen Formen. Jede ist optional und darf null bzw. leer sein — lieber leer als erfunden.
   · "briefs": bis zu 5 Kurzmeldungen ("Kurz & wichtig") aus Storys, die sonst nirgends im Heft vorkommen: Feld "i", "headline" (höchstens 70 Zeichen) und "body" (1 bis 2 Sätze, 30 bis 60 Wörter).
   · "callout": die ZAHL DER WOCHE. "label" (z. B. "Zahl der Woche") und "text" (1 bis 2 Sätze): eine konkrete Zahl, die im Auszug steht, und warum sie für ihn zählt. Nur wenn eine solche Zahl wirklich dort steht, sonst null.
   · "quote": das ZITAT DER WOCHE — WÖRTLICH aus einem Auszug, in der Originalsprache des Artikels, 1 bis 3 Sätze, mit "source" (das Medium). Wenn du keinen Satz wörtlich zitieren kannst, schreibe null. Ein erfundenes oder übersetztes Zitat wird verworfen.
   · "term": BEGRIFF DER WOCHE. "name" (ein Fachbegriff aus den Storys) und "text" (2 bis 3 Sätze): was er bedeutet und in welchem Zusammenhang er diese Woche vorkam, so erklärt, dass er ihn im Meeting benutzen kann.
   · "tryThis": "PROBIER DAS" — eine Sache, die er diese Woche konkret tun oder ausprobieren könnte, 2 bis 3 Sätze, aus dem Material abgeleitet.
- "closing": ein Schlussabsatz, 4 bis 6 Sätze: was das zusammen für seine nächste Woche bedeutet.
- "greeting": ein bis zwei Sätze, was dir an IHM diese Woche aufgefallen ist. NUR wenn die Storys es hergeben, sonst null. Keine erfundene Beobachtung über ihn.

REGELN
- LÄNGE MIT SUBSTANZ: er will ein Heft, in dem er lesen kann, nicht eine Liste. Aber jede Zahl, jedes Beispiel und jeder Gedanke kommt EINMAL vor — Länge entsteht durch Tiefe, nicht durch Wiederholung.
- DER AUFMACHER BRAUCHT EINEN AUSZUG. Eine Story, bei der "Auszug: nicht lesbar" steht, ist hinter einer Paywall: sie darf als kurze Notiz erscheinen ("hinter der Paywall: …", ein Satz zur Einordnung), aber NIEMALS der Aufmacher sein. Für den Aufmacher nimm eine Story MIT Auszug.
- Aber nichts erfinden: was nicht im Auszug oder in der Einordnung steht, behauptest du NICHT. Keine Zahl, keine Frist, kein Name, kein Zitat, das dort nicht steht. Wenn ein Auszug fehlt oder dünn ist, schreibe kürzer und sage, worum es geht — nie ausschmücken.
- ÜBER VTU WEISST DU NUR, DASS ER DORT ARBEITET. Was die Firma macht, wie gross sie ist, welche Produkte sie hat: unbekannt. Schreibe nicht "Unternehmen wie VTU, die KI-Lösungen entwickeln" — schreibe "bei VTU" und bleib bei seiner Rolle.
- Nicht alles aufnehmen: was seine Rolle nicht berührt, lässt du weg.
- Dünne Woche: wenn wenig Substanz da ist, schreibe das im "dek" ("eine stillere Woche"), mach die Beiträge kürzer und lass Extras leer — rate nicht auf, was gewesen sein könnte.
- Zweite Person, Deutsch, kein Marketing-Ton, keine Emoji, keine Aufzählungszeichen im Fliesstext.
- Schreibe das Heft, nicht eine Analyse darüber. Keine Vorrede, keine Erklärung, kein Kommentar zu deiner Wahl.

Antworte SOFORT und NUR mit diesem JSON (die erste Zeile ist die Form, nicht ein Beispiel zum Nachdenken):
{"title":"…","dek":"…","lead":{"i":1,"headline":"…","body":"…"},"sections":[{"name":"…","items":[{"i":2,"headline":"…","body":"…"}]}],"extras":{"briefs":[{"i":3,"headline":"…","body":"…"}],"callout":{"label":"Zahl der Woche","text":"…"},"quote":{"text":"…","source":"…"},"term":{"name":"…","text":"…"},"tryThis":"…"},"closing":"…","greeting":null}`;

const TEXT_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36";

/**
 * THE ARTICLE'S OWN WORDS (2026-12-13). The issue was shallow because it was writing from headlines; this fetches
 * the piece and hands the excerpt to the writer. Tolerant by design: a paywall, a 403 or a JS-only page returns
 * `null` and the piece is then written from its title — shorter, honestly, rather than padded with guesses.
 * Google News links resolve to nothing (see news-rss), so those stories simply have no excerpt.
 */
/**
 * A PAYWALL ANNOUNCES ITSELF IN THE TITLE (2026-12-13, measured house by house): heise puts "heise+ |" or
 * "heise-Angebot:" in front of everything it sells, diePresse and derStandard append "[premium]", others say
 * "nur für Abonnenten". Those items rarely give text, and a teaser is not an article — so they are labelled
 * instead of written up, and never become the cover story.
 */
export function looksPaywalled(title: string): boolean {
  return /(^\s*heise\+|heise-angebot|\[premium\]|\(premium\)|nur f(ü|ue)r abonnenten|^paywall\b)/i.test(
    String(title ?? "")
  );
}

export async function fetchArticleText(url: string, maxChars = 4000): Promise<string | null> {
  try {
    const { resolvePublisherUrl } = await import("./news-rss");
    const target = /news\.google\.com/i.test(url) ? await resolvePublisherUrl(url) : url;
    if (!target) return null;
    const res = await fetch(target, {
      headers: { "User-Agent": TEXT_UA, Accept: "text/html,application/xhtml+xml" },
      signal: AbortSignal.timeout(12_000),
    });
    if (!res.ok) return null;
    const html = await res.text();
    const cleaned = html
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<(nav|header|footer|aside|form|figure)[\s\S]*?<\/\1>/gi, " ");
    const body =
      /<article[^>]*>([\s\S]{200,}?)<\/article>/i.exec(cleaned)?.[1] ??
      /<main[^>]*>([\s\S]{200,}?)<\/main>/i.exec(cleaned)?.[1] ??
      cleaned;
    const text = body
      .replace(/<[^>]+>/g, " ")
      .replace(/&[a-z#0-9]+;/gi, " ")
      .replace(/\s+/g, " ")
      .trim();
    // Under 400 characters after stripping is a cookie wall or a stub, not an article.
    if (text.length < 400) return null;
    return text.slice(0, maxChars);
  } catch {
    return null;
  }
}

/** The lead's own picture. One request, tolerant, `null` on anything unexpected — a missing image is not an error. */
export async function fetchOgImage(url: string): Promise<string | null> {
  try {
    // A Google News link is a redirect page, not an article — its HTML has no og:image. Resolve first, so the
    // lead's picture works for the RSS items too and not just for the ones Tavily found.
    const { resolvePublisherUrl } = await import("./news-rss");
    const target = /news\.google\.com/i.test(url) ? (await resolvePublisherUrl(url)) ?? url : url;
    const res = await fetch(target, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36",
        Accept: "text/html",
      },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    const html = (await res.text()).slice(0, 200_000);
    const m =
      html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i) ??
      html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i) ??
      html.match(/<meta[^>]+name=["']twitter:image["'][^>]+content=["']([^"']+)["']/i);
    const raw = m?.[1]?.trim();
    if (!raw) return null;
    const absolute = new URL(raw, target).toString();
    return /^https?:\/\//i.test(absolute) ? absolute : null;
  } catch {
    return null;
  }
}

export interface IssueRefresh {
  weekStart: string;
  itemCount: number;
  storyCount: number;
  sections: number;
  wrote: boolean;
}

/**
 * Build the issue for the week containing `day` (default: today). Idempotent — a second run replaces the whole
 * row, because a magazine that grows after it is published is a feed.
 */
export async function refreshRoleIssue(day = logicalDay()): Promise<IssueRefresh> {
  const { createServiceClient } = await import("./supabase");
  const { LLM_MODEL, LIGHT_REASONING, llmClient, outputLimit, sampling } = await import("./llm");
  const db = createServiceClient();

  const weekStart = weekMonday(day);
  const { from, to } = issueWindow(weekStart);
  const { data, error } = await db
    .from("role_news")
    .select("day,rank,title,url,outlet,published_at,why,tag,score")
    .gte("day", from)
    .lte("day", to)
    .order("score", { ascending: false })
    .limit(60);
  if (error) throw new Error(error.message);

  const rows = (data ?? []) as RadarRow[];
  const stories = groupStories(rows);
  const empty: IssueRefresh = { weekStart, itemCount: rows.length, storyCount: stories.length, sections: 0, wrote: false };
  if (stories.length === 0) {
    console.log(`  [issue] ${weekStart}: no radar items this week — no issue written (an empty magazine is not a magazine)`);
    return empty;
  }

  // THE EXCERPTS — the difference between a teaser and something he LEARNS from (his report: "die artikel sind
  // schon viel zu kurz"). Ten pages, in parallel, once a week; a story whose page cannot be read keeps its title
  // and is written shorter rather than padded.
  const texts = await Promise.all(stories.slice(0, 10).map((s) => fetchArticleText(s.sources[0]?.url ?? "")));
  const readable = texts
    .map((t, i) => (t && !looksPaywalled(stories[i]?.title ?? "") ? i + 1 : 0))
    .filter((n) => n > 0);
  console.log(
    `  [issue] ${weekStart}: ${readable.length}/${texts.length} Artikeltexte gelesen` +
      (readable.length < texts.length ? ` (ohne Text: ${stories.slice(0, 10).length - readable.length}, meist Paywall)` : "")
  );
  // THE LEAD MUST BE ONE HE CAN ACTUALLY READ (2026-12-13, his question: "Paywall Artikel müssen wir rausnehmen
  // oder?"). Not removed — a paywalled story is still worth a one-line note, because knowing THAT it exists is
  // information. But the cover story cannot be written from a headline, so the model is told which numbers carry
  // an excerpt, and a reply that ignores it is not accepted.
  const leadRule = readable.length
    ? `\n\nWICHTIG FUER DIESES HEFT: der Aufmacher (Feld "i") MUSS eine dieser Storys sein — nur sie haben einen Auszug: ${readable.join(", ")}.`
    : "";

  // AN EMPTY RUN IS NOT A THIN ISSUE (2026-12-13, first live run): `finish=stop` with 1,893 completion tokens of
  // which ALL 1,893 were reasoning and not one character of JSON — the failure that once cost him a morning of
  // affirmations, with the same two answers: the prompt now spells out the shape and forbids a preamble, and a
  // second attempt runs with double the budget instead of quietly writing no issue. If both come back empty the
  // run writes NOTHING and says so loudly, because a silent Sunday is worse than a loud log.
  const ask = (budget: number) =>
    llmClient().chat.completions.create({
      model: LLM_MODEL,
      ...sampling(0.3),
      ...LIGHT_REASONING,
      ...outputLimit(budget),
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: ISSUE_SYSTEM },
        {
          role: "user",
          content: `Woche ${from} bis ${to}. Storys:\n\n${renderStories(stories, texts)}${leadRule}`,
        },
      ],
    });

  // A reply is only usable when its lead can be written from an excerpt: a cover story resting on a paywalled
  // headline is the "headline with a sentence" he rejected this morning, just longer.
  const usable = (p: ParsedIssue | null): p is ParsedIssue =>
    !!p && (readable.length === 0 || !!texts[p.lead.i - 1]);

  // THE BUDGET MOVED WITH THE LENGTH (2026-12-16): a 500–700-word lead plus longer pieces plus five extra forms
  // is roughly twice the text it used to be, and the model reasons before it writes.
  let res = await ask(14000);
  let raw = res.choices[0]?.message?.content ?? "";
  let parsed = parseIssueReply(raw, stories.length);
  if (!usable(parsed)) {
    const usage = (res.usage ?? {}) as {
      completion_tokens?: number;
      completion_tokens_details?: { reasoning_tokens?: number };
    };
    console.warn(
      `  [issue] ${weekStart}: first attempt was not a usable issue (finish=${res.choices[0]?.finish_reason ?? "?"} ` +
        `chars=${raw.length} reasoning=${usage.completion_tokens_details?.reasoning_tokens ?? "?"}/` +
        `${usage.completion_tokens ?? "?"}) — retrying once with double the budget`
    );
    res = await ask(28000);
    raw = res.choices[0]?.message?.content ?? "";
    parsed = parseIssueReply(raw, stories.length);
  }
  if (!usable(parsed)) {
    const usage = (res.usage ?? {}) as { completion_tokens?: number; completion_tokens_details?: { reasoning_tokens?: number } };
    console.warn(
      `  [issue] ${weekStart}: the reply was not a usable issue — nothing written. finish=${res.choices[0]?.finish_reason ?? "?"} ` +
        `chars=${raw.length} reasoning=${usage.completion_tokens_details?.reasoning_tokens ?? "?"}/${usage.completion_tokens ?? "?"} ` +
        `first 200: ${raw.replace(/\s+/g, " ").slice(0, 200)}`
    );
    return empty;
  }

  const asItem = (i: number, headline: string, body: string): IssueItem => {
    const s = stories[i - 1];
    const first = s.sources[0];
    return {
      headline,
      body,
      url: first?.url ?? "",
      outlet: first?.outlet ?? null,
      published_at: first?.published_at ?? null,
      // No excerpt = paywall or a JS-only page. The item stays, because "this exists" is information; the UI
      // labels it and the lead rule above keeps it off the cover.
      paywalled: !texts[i - 1] || looksPaywalled(s.title),
    };
  };

  const leadStory = stories[parsed.lead.i - 1];
  const lead: IssueLead = {
    ...asItem(parsed.lead.i, parsed.lead.headline || leadStory.title, parsed.lead.body),
    image: await fetchOgImage(leadStory.sources[0]?.url ?? ""),
  };
  const sections: IssueSection[] = parsed.sections.map((s) => ({
    name: s.name,
    items: s.items.map((it) => asItem(it.i, it.headline, it.body)),
  }));

  // THE EXTRAS, resolved to the stories they point at — and the quote checked against the real excerpts: a
  // "Zitat" that is not verbatim in any of them was made up, and is dropped instead of printed.
  const briefs: IssueBrief[] = parsed.extras.briefs.map((b) => {
    const s = stories[b.i - 1];
    const first = s.sources[0];
    return { headline: b.headline, body: b.body, url: first?.url ?? "", outlet: first?.outlet ?? null };
  });
  const quote = parsed.extras.quote && groundedIn(parsed.extras.quote.text, texts) ? parsed.extras.quote : null;
  if (parsed.extras.quote && !quote) {
    console.warn(`  [issue] ${weekStart}: the quote was not verbatim in any excerpt — dropped`);
  }
  const extras: IssueExtras = {
    briefs,
    callout: parsed.extras.callout,
    quote,
    term: parsed.extras.term,
    tryThis: parsed.extras.tryThis,
  };

  // Every source that made it into the issue, plus the ones that only corroborate the lead.
  const usedIndexes = [
    parsed.lead.i,
    ...parsed.sections.flatMap((s) => s.items.map((i) => i.i)),
    ...parsed.extras.briefs.map((b) => b.i),
  ];
  const sources: IssueSource[] = usedIndexes.flatMap((i) => {
    const s = stories[i - 1];
    return s.sources.map((src) => ({ headline: s.title, url: src.url, outlet: src.outlet }));
  });

  const row = {
    week_start: weekStart,
    title: parsed.title,
    dek: parsed.dek,
    lead,
    sections,
    closing: parsed.closing,
    greeting: parsed.greeting,
    sources,
    extras,
    item_count: rows.length,
    created_at: new Date().toISOString(),
  };
  const { error: writeError } = await db.from("role_issue").upsert(row, { onConflict: "week_start" });
  if (writeError) throw new Error(`could not store the issue: ${writeError.message}`);

  const landed = [
    briefs.length ? `${briefs.length} brief(s)` : null,
    extras.callout ? "callout" : null,
    extras.quote ? "quote" : null,
    extras.term ? "term" : null,
    extras.tryThis ? "tryThis" : null,
  ].filter(Boolean);
  console.log(
    `  [issue] ${weekStart}: ${rows.length} items → ${stories.length} stories → wrote "${parsed.title}" ` +
      `(${sections.length} section(s), lead ${lead.body.length} chars, image ${lead.image ? "yes" : "none"}; ` +
      `extras: ${landed.join(", ") || "none"})`
  );
  return { weekStart, itemCount: rows.length, storyCount: stories.length, sections: sections.length, wrote: true };
}

interface IssueRow {
  week_start: string;
  title: string;
  dek: string | null;
  lead: IssueLead;
  sections: IssueSection[];
  closing: string | null;
  greeting: string | null;
  sources: IssueSource[];
  extras: unknown;
  item_count: number;
  created_at: string;
}

function toIssue(row: IssueRow): RoleIssue {
  return {
    weekStart: String(row.week_start).slice(0, 10),
    title: row.title,
    dek: row.dek,
    lead: row.lead,
    sections: Array.isArray(row.sections) ? row.sections : [],
    closing: row.closing,
    greeting: row.greeting,
    sources: Array.isArray(row.sources) ? row.sources : [],
    extras: normalizeExtras(row.extras),
    itemCount: row.item_count,
    createdAt: row.created_at,
  };
}

/** The issue for this week (or the newest one) plus the shelf under it. */
export async function getRoleIssue(day = logicalDay()): Promise<{ current: RoleIssue | null; shelf: RoleIssue[] }> {
  const { createServiceClient } = await import("./supabase");
  const db = createServiceClient();
  const { data, error } = await db
    .from("role_issue")
    .select("week_start,title,dek,lead,sections,closing,greeting,sources,extras,item_count,created_at")
    .order("week_start", { ascending: false })
    .limit(SHELF_LIMIT + 1);
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as IssueRow[];
  const { current, shelf } = splitIssues(
    rows.map((r) => ({ ...toIssue(r) })),
    weekMonday(day)
  );
  return { current: current ?? null, shelf };
}
