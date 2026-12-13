// OUR OWN NEWS SOURCE — RSS, no key, no third party in the middle (2026-12-13).
//
// His question: "ich weiß dass wir grad irgendwie über eine third party web scrapen … können wir das auch selber
// bauen oder so?" The honest answer was: we were not scraping, we were SEARCHING (Tavily, a paid search API);
// and the self-built version of "search" for news is RSS — Google News' per-query feed is free, needs no key,
// and is exactly what an aggregator hands out on purpose.
//
// WHAT THIS BUYS: no key, no per-search cost, a real publisher URL (once resolved), the publisher's NAME as a
// first-class field, and a publish date we can trust. WHAT IT COSTS: two pieces of parsing noise.
//   1. GOOGLE'S LINKS ARE OPAQUE. `news.google.com/rss/articles/CBMi…` is not the article — it is a redirect
//      page, and the real URL only appears after following it. We try, and fall back to the Google link: a link
//      that opens is worth more than a pretty one that 404s. The outlet name never depends on that resolution,
//      because `<source url="…">` carries it.
//   2. EVERY GOOGLE TITLE ENDS IN " - Publisher". Left in, that suffix ruins dedupe (`storyOverlap` would see
//      the outlet as part of the story) and it reads badly in a briefing, so it is stripped when it matches.
//
// NO CRAWLER. This reads feeds that exist to be read, at a handful of queries a day. Anything else — arbitrary
// pages, LinkedIn, paywalls — is a different trade (robots.txt, breakage every month, and a ToS question) and is
// deliberately not in here.

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36";

export interface FeedItem {
  title: string;
  link: string;
  /** Real publisher URL when the redirect could be followed, otherwise the aggregator link. */
  published_at: string | null;
  /** The HOUSE (heise.de, techcrunch.com) — never the byline. See sourceOf(). */
  outlet: string | null;
  outlet_url: string | null;
  /** Who wrote it, when the feed says so. Kept apart on purpose (2026-12-13). */
  author: string | null;
  image: string | null;
  summary: string | null;
}

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "–",
  mdash: "—",
  hellip: "…",
  auml: "ä",
  ouml: "ö",
  uuml: "ü",
  Auml: "Ä",
  Ouml: "Ö",
  Uuml: "Ü",
  szlig: "ß",
  euro: "€",
  laquo: "«",
  raquo: "»",
  bdquo: "„",
  ldquo: "“",
  rdquo: "”",
  lsquo: "‘",
  rsquo: "’",
};

/** `&` / `&#8211;` / `&#x27;` → the character. Pure. */
export function decodeEntities(raw: string): string {
  return String(raw ?? "").replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (whole, code: string) => {
    if (code.startsWith("#x") || code.startsWith("#X")) {
      const n = Number.parseInt(code.slice(2), 16);
      return Number.isFinite(n) ? String.fromCodePoint(n) : whole;
    }
    if (code.startsWith("#")) {
      const n = Number.parseInt(code.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : whole;
    }
    return ENTITIES[code] ?? whole;
  });
}

/** Strip CDATA wrappers, tags and entities — feed text as a human reads it. Pure. */
export function plainText(raw: string): string {
  const withoutCdata = String(raw ?? "").replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1");
  return decodeEntities(withoutCdata.replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

function tag(block: string, name: string): string | null {
  const re = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i");
  const m = block.match(re);
  return m ? m[1] : null;
}

/** `<link href="…"/>` in Atom, `<link>…</link>` in RSS — and Google wraps the href in a redirect. Pure. */
function linkOf(block: string): string | null {
  const plain = tag(block, "link");
  if (plain && /^https?:\/\//i.test(plain.trim())) return plain.trim();
  const href = block.match(/<link[^>]+href=["']([^"']+)["']/i);
  if (href) return decodeEntities(href[1]).trim();
  const guid = tag(block, "guid");
  if (guid && /^https?:\/\//i.test(guid.trim())) return guid.trim();
  return null;
}

function dateOf(block: string): string | null {
  const raw = tag(block, "pubDate") ?? tag(block, "published") ?? tag(block, "updated") ?? tag(block, "dc:date");
  if (!raw) return null;
  const parsed = new Date(plainText(raw));
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

/** The image a feed carries, in the three shapes that actually occur. Pure. */
function imageOf(block: string): string | null {
  const media = block.match(/<media:content[^>]+url=["']([^"']+)["']/i);
  if (media) return decodeEntities(media[1]).trim();
  const thumb = block.match(/<media:thumbnail[^>]+url=["']([^"']+)["']/i);
  if (thumb) return decodeEntities(thumb[1]).trim();
  const enclosure = block.match(/<enclosure[^>]+url=["']([^"']+)["'][^>]*type=["']image\/[^"']+["']/i);
  if (enclosure) return decodeEntities(enclosure[1]).trim();
  const img = block.match(/<img[^>]+src=["']([^"']+)["']/i);
  if (img) return decodeEntities(img[1]).trim();
  return null;
}

/**
 * THE HOUSE, NOT THE BYLINE (2026-12-13, found by probing every feed's text): most publisher feeds name no
 * `<source>`, only an `<author>` — and because this fell back to the author, the briefing credited "Aisha Malik"
 * and "Ben Thompson" as the outlet, and 884 items from eleven feeds looked like 202 different sources. An author
 * is a person, an outlet is a paper; the caller fills the house from the feed URL when the item names none.
 */
function sourceOf(block: string): { name: string | null; url: string | null } {
  const m = block.match(/<source[^>]*url=["']([^"']+)["'][^>]*>([\s\S]*?)<\/source>/i);
  if (m) return { name: plainText(m[2]) || null, url: decodeEntities(m[1]).trim() };
  const noUrl = tag(block, "source");
  if (noUrl) return { name: plainText(noUrl) || null, url: null };
  return { name: null, url: null };
}

/** The byline, when the feed carries one. Never used as the outlet. */
function authorOf(block: string): string | null {
  const raw = tag(block, "dc:creator") ?? tag(block, "author") ?? block.match(/<author[^>]*>([\s\S]*?)<\/author>/i)?.[1];
  if (!raw) return null;
  const text = plainText(raw).replace(/^by\s+/i, "").trim();
  return text || null;
}

/**
 * GOOGLE APPENDS " - Publisher" TO EVERY TITLE. Left in, the publisher becomes part of the story for
 * `storyOverlap`, so the same news from two outlets would no longer match — and the briefing would print
 * "… - heise.de" under a headline that already names the outlet. Pure, and only when the tail really is the
 * feed's own source name.
 */
export function stripOutletSuffix(title: string, outlet: string | null): string {
  const t = String(title ?? "").trim();
  if (!outlet) return t;
  const suffix = ` - ${outlet.trim()}`;
  return t.toLowerCase().endsWith(suffix.toLowerCase()) ? t.slice(0, t.length - suffix.length).trim() : t;
}

function hostOf(raw: string | null): string | null {
  if (!raw) return null;
  try {
    return new URL(raw).hostname.replace(/^www\./i, "").toLowerCase() || null;
  } catch {
    return null;
  }
}

/**
 * RSS 2.0 and Atom in one list. A feed that is neither returns `[]` — a broken source must never throw, because
 * this runs unattended every morning.
 */
export function parseFeed(xml: string): FeedItem[] {
  const text = String(xml ?? "");
  const blocks = text.match(/<item[\s>][\s\S]*?<\/item>/gi) ?? text.match(/<entry[\s>][\s\S]*?<\/entry>/gi) ?? [];
  const items: FeedItem[] = [];
  for (const block of blocks) {
    const link = linkOf(block);
    const rawTitle = tag(block, "title");
    if (!link || !rawTitle) continue;
    const source = sourceOf(block);
    const title = stripOutletSuffix(plainText(rawTitle), source.name);
    if (!title) continue;
    const description = tag(block, "description") ?? tag(block, "summary") ?? tag(block, "content");
    items.push({
      title,
      link,
      published_at: dateOf(block),
      outlet: source.name ?? hostOf(link),
      outlet_url: source.url ?? null,
      author: authorOf(block),
      image: imageOf(block),
      summary: description ? plainText(description).slice(0, 400) || null : null,
    });
  }
  return items;
}

/**
 * THE REDIRECT (see the header). `fetch` follows it, so the final `response.url` is the publisher — except when
 * Google answers with a consent/JS page, in which case it stays on news.google.com and we keep what we have.
 * Best-effort by design: the caller falls back to the Google link.
 */
export async function resolvePublisherUrl(link: string): Promise<string | null> {
  if (!/news\.google\.com/i.test(link)) return link;
  try {
    const res = await fetch(link, {
      headers: { "User-Agent": UA, Accept: "text/html,application/xhtml+xml" },
      redirect: "follow",
      signal: AbortSignal.timeout(8000),
    });
    const final = res.url;
    if (final && !/news\.google\.com/i.test(final) && /^https?:\/\//i.test(final)) return final;
    return null;
  } catch {
    return null;
  }
}

/**
 * Google News RSS for one query. `hl`/`gl`/`ceid` are what shape the language and the country — AT/de this time,
 * because "was passiert in meinem Feld" for him means Vienna, not the US.
 */
/**
 * THE FEEDS THAT GIVE MORE THAN GOOGLE DOES (2026-12-13, measured with scripts/_probe-feeds.ts).
 *
 * Google News RSS answers 400 items a day, but every link is a news.google.com redirect (resolving it
 * server-side returns null — it is a JS page) and not one item carries a picture. These publisher feeds were
 * probed for real and all of them answer with DIRECT links AND images: heise 153/145 images, euractiv 50/50,
 * cio 20/20, computerwoche 20/20, gruenderszene 20/20, handelsblatt 20/20, golem 39/39, brutkasten 10/10,
 * artificialintelligenceact.eu 28/8 — plus derstandard (160) and diepresse (78), which carry no images but the
 * two most Austrian newsrooms in the list.
 *
 * A dead feed must never break a morning, so each one is fetched independently and a failure is just zero items.
 */
export const NAMED_FEEDS = [
  // ── SEIN HANDWERK: Produktmanagement und angewandte KI ────────────────────────────────────────────────────
  // His correction on 2026-12-13: "ich lese grad eh nix … mir gehts auch nicht nur um österreichische news
  // sondern um news generell … fachzeitschriften machen auch sinn". So the spine of the list is the trade press
  // of HIS craft, measured in scripts/_probe-trade-feeds.ts — all with direct links and pictures.
  "https://www.lennysnewsletter.com/feed", // Product/AI, 20 items, 20 images — the closest thing to his job
  "https://www.producttalk.org/feed/", // Teresa Torres: discovery, continuous interviewing
  "https://www.productcompass.pm/feed", // Paweł Huryn: PM + AI agents, 20/20 images
  "https://www.oneusefulthing.org/feed", // Ethan Mollick: organisational AI adoption — his KI-Champion problem
  "https://stratechery.com/feed/", // Ben Thompson: strategy, "what it means", not "what happened"
  "https://feed.infoq.com/", // engineering-leadership practice
  // ── WAS IN DER KI-WELT PASSIERT (international) ───────────────────────────────────────────────────────────
  "https://www.technologyreview.com/feed/",
  "https://arstechnica.com/ai/feed/",
  "https://www.theverge.com/rss/ai-artificial-intelligence/index.xml",
  "https://techcrunch.com/category/artificial-intelligence/feed/",
  "https://www.zdnet.com/topic/artificial-intelligence/rss.xml",
  "https://simonwillison.net/atom/everything/", // practical LLM work, no hype
  "https://www.platformer.news/feed",
  // ── REGULIERUNG UND POLITIK ───────────────────────────────────────────────────────────────────────────────
  "https://www.artificialintelligenceact.eu/feed/", // the AI Act itself, primary source
  "https://www.euractiv.de/feed/", // EU policy in German
  "https://importai.substack.com/feed", // Jack Clark: research + policy, weekly
  "https://futureoflife.org/feed/",
  // ── DACH: sein Arbeitsmarkt, seine Sprache ────────────────────────────────────────────────────────────────
  "https://www.heise.de/rss/heise-atom.xml", // 153 items, 145 images: the reliable German tech daily
  "https://www.golem.de/rss.php?feed=RSS2.0",
  "https://www.handelsblatt.com/contentexport/feed/technologie",
  "https://www.gruenderszene.de/feed",
  "https://www.derbrutkasten.com/feed",
  // ── EUROPA: wo seine nächste Rolle und sein nächster Arbeitgeber sitzen ───────────────────────────────────
  "https://tech.eu/feed/",
  "https://sifted.eu/feed",
  "https://www.eu-startups.com/feed/",
  // The two Austrian generalists: kept for the local angle (a liability law for AI is his issue), but they are
  // keyword-filtered in role-radar.ts because they also publish the police report.
  "https://www.derstandard.at/rss",
  "https://www.diepresse.com/rss",
];

/** Six hours: the radar runs once a morning, the issue once a Sunday evening — a second read in the same process
 *  must not hit eleven servers again. */
const FEED_CACHE_MS = 6 * 60 * 60 * 1000;
let feedCache: { at: number; items: FeedItem[] } | null = null;

/**
 * FEEDS LIE ABOUT THEIR ENCODING (2026-12-13, seen in the first real mix): derStandard and diePresse declare
 * ISO-8859-1 and deliver Latin-1 bytes, so `res.text()` — which assumes UTF-8 — turned every umlaut into "�":
 * "OpenAI k�nnte an die B�rse gehen". A briefing with broken letters is a broken briefing, so the prolog (or
 * the Content-Type) decides how the bytes are read. Pure enough to test: it takes bytes and returns text.
 */
export function decodeFeedBytes(buf: ArrayBuffer, contentType = ""): string {
  const bytes = new Uint8Array(buf);
  const head = new TextDecoder("latin1").decode(bytes.slice(0, 400));
  const declared =
    /encoding=["']([\w-]+)["']/i.exec(head)?.[1] ?? /charset=([\w-]+)/i.exec(contentType)?.[1] ?? "utf-8";
  try {
    return new TextDecoder(declared.toLowerCase()).decode(bytes);
  } catch {
    return new TextDecoder("utf-8").decode(bytes);
  }
}

async function readFeed(res: Response): Promise<string> {
  const contentType = res.headers.get("content-type") ?? "";
  const declared = (/charset=([\w-]+)/i.exec(contentType)?.[1] ?? "utf-8").toLowerCase();
  // Only pay for the ArrayBuffer path when the server says it is not UTF-8; the common case stays cheap.
  if (declared === "utf-8" || declared === "utf8") return res.text();
  return decodeFeedBytes(await res.arrayBuffer(), contentType);
}

export async function fetchNamedFeeds(maxAgeMs = FEED_CACHE_MS): Promise<FeedItem[]> {
  if (feedCache && Date.now() - feedCache.at < maxAgeMs) return feedCache.items;
  const pages = await Promise.all(
    NAMED_FEEDS.map(async (url) => {
      try {
        const res = await fetch(url, {
          headers: { "User-Agent": UA, Accept: "application/rss+xml,application/atom+xml,application/xml,text/xml" },
          signal: AbortSignal.timeout(12_000),
        });
        if (!res.ok) return [];
        const feedHost = new URL(url).hostname.replace(/^www\./i, "");
        return parseFeed(await readFeed(res)).map((item) => ({
          ...item,
          // A feed knows its own home even when an item does not name it — and that home is the HOUSE, which is
          // what a briefing may print. The byline lives in `author` and never becomes the source.
          outlet: item.outlet ?? feedHost,
          outlet_url: item.outlet_url ?? new URL(url).origin,
        }));
      } catch {
        return [];
      }
    })
  );
  const items = pages.flat();
  feedCache = { at: Date.now(), items };
  return items;
}

export async function fetchGoogleNews(query: string, opts: { locale?: string } = {}): Promise<FeedItem[]> {
  const locale = opts.locale ?? "de";
  const [hl, gl] = locale === "de" ? ["de", "AT"] : [locale, "US"];
  const url =
    `https://news.google.com/rss/search?q=${encodeURIComponent(query)}` +
    `&hl=${hl}&gl=${gl}&ceid=${gl}:${hl}`;
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": UA, Accept: "application/rss+xml,application/xml" },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return [];
    return parseFeed(await readFeed(res));
  } catch {
    return [];
  }
}
