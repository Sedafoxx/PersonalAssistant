// OUR OWN NEWS SOURCE, ASSERTED (2026-12-13).
//
// The RSS parser is the riskiest pure code in the new pipeline: it eats whatever a publisher sends, and every
// real feed is slightly different. These are the shapes actually measured today — heise (Atom with entities),
// euractiv (RSS with CDATA and an enclosure), Google News (RSS with `<source url>` and " - Publisher" suffixes) —
// plus the malformed cases that must return nothing instead of throwing, because this runs unattended.
import {
  NAMED_FEEDS,
  decodeEntities,
  parseFeed,
  plainText,
  stripOutletSuffix,
} from "../src/lib/news-rss";
import { isDirectLink } from "../src/lib/role-issue";

let pass = 0;
let fail = 0;
function check(name: string, ok: boolean, detail = ""): void {
  if (ok) {
    pass++;
    console.log(`  PASS ${name}`);
  } else {
    fail++;
    console.log(`  FAIL ${name}${detail ? `  (${detail})` : ""}`);
  }
}

console.log("decodeEntities / plainText");
check("named entities", decodeEntities("Tom & Jerry") === "Tom & Jerry");
check("German umlauts", decodeEntities("Gr&uuml;n") === "Grün");
check("numeric entities", decodeEntities("2026&#8211;2028") === "2026–2028");
check("hex entities", decodeEntities("it&#x27;s") === "it's");
check("CDATA is unwrapped", plainText("<![CDATA[Ein <b>Titel</b> & mehr]]>") === "Ein Titel & mehr");
check("tags are stripped to spaces", plainText("<p>zwei</p><p>Wörter</p>") === "zwei Wörter");
check("an unknown entity stays literal", decodeEntities("&unknown;") === "&unknown;");

console.log("\nstripOutletSuffix — Google appends ' - Publisher'");
check("the suffix goes", stripOutletSuffix("EU AI Act: Was gilt - heise online", "heise online") === "EU AI Act: Was gilt");
check("it is case-insensitive", stripOutletSuffix("Titel - Heise Online", "heise online") === "Titel");
check("a title that merely ends in a dash keeps it", stripOutletSuffix("Was jetzt - und danach", "heise online") === "Was jetzt - und danach");
check("no outlet means no strip", stripOutletSuffix("Titel - irgendwas", null) === "Titel - irgendwas");

console.log("\nparseFeed — Atom (the heise shape)");
const atom = `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom">
  <title>heise</title>
  <entry>
    <title>Cyberangriff auf britische Atomenergiebehörde</title>
    <link href="https://www.heise.de/news/cyberangriff-1.html"/>
    <published>2026-12-13T08:12:00Z</published>
    <summary>Ein Angriff & seine Folgen.</summary>
    <media:content url="https://www.heise.de/bilder/1.jpg" medium="image"/>
  </entry>
</feed>`;
const atomItems = parseFeed(atom);
check("one entry parsed", atomItems.length === 1);
check("the Atom href becomes the link", atomItems[0]?.link === "https://www.heise.de/news/cyberangriff-1.html");
check("the published date becomes ISO", atomItems[0]?.published_at === "2026-12-13T08:12:00.000Z");
check("the summy text is decoded", atomItems[0]?.summary === "Ein Angriff & seine Folgen.");
check("media:content is the image", atomItems[0]?.image === "https://www.heise.de/bilder/1.jpg");

console.log("\nparseFeed — RSS (the euractiv shape)");
const rss = `<?xml version="1.0"?><rss version="2.0"><channel>
  <item>
    <title><![CDATA[Französische Grüne unterstützen Mélenchon]]></title>
    <link>https://www.euractiv.de/section/wahlen/news/1/</link>
    <pubDate>Sat, 13 Dec 2026 06:00:00 +0000</pubDate>
    <description><![CDATA[<p>Ein Absatz.</p>]]></description>
    <enclosure url="https://www.euractiv.de/img/2.jpg" type="image/jpeg" length="1234"/>
  </item>
</channel></rss>`;
const rssItems = parseFeed(rss);
check("one item parsed", rssItems.length === 1);
check("CDATA title is plain", rssItems[0]?.title === "Französische Grüne unterstützen Mélenchon");
check("RFC-822 date becomes ISO", rssItems[0]?.published_at?.startsWith("2026-12-13T06:00:00") === true);
check("an image enclosure becomes the image", rssItems[0]?.image === "https://www.euractiv.de/img/2.jpg");
check("the description is text, not HTML", rssItems[0]?.summary === "Ein Absatz.");

console.log("\nparseFeed — Google News (a redirect link and a named source)");
const google = `<rss><channel><item>
  <title>EU AI Act: Was Unternehmen beachten müssen - trend.at</title>
  <link>https://news.google.com/rss/articles/CBMiabc?oc=5</link>
  <pubDate>Sat, 13 Dec 2026 09:00:00 GMT</pubDate>
  <source url="https://www.trend.at">trend.at</source>
</item></channel></rss>`;
const googleItems = parseFeed(google);
check("the publisher suffix is stripped", googleItems[0]?.title === "EU AI Act: Was Unternehmen beachten müssen");
check("the source name is the outlet", googleItems[0]?.outlet === "trend.at");
check("the source url is kept", googleItems[0]?.outlet_url === "https://www.trend.at");
check("a Google link is NOT a direct link", isDirectLink(googleItems[0].link) === false);
check("a publisher link IS", isDirectLink("https://www.heise.de/news/x.html") === true);

console.log("\nparseFeed — the house is not the byline");
const byline = parseFeed(`<rss><channel><item>
  <title>Gemini in Chrome kann jetzt gespeicherte Infos anwenden</title>
  <link>https://techcrunch.com/2026/12/13/gemini-chrome/</link>
  <dc:creator><![CDATA[Aisha Malik]]></dc:creator>
  <pubDate>Sat, 13 Dec 2026 10:00:00 GMT</pubDate>
</item></channel></rss>`);
check("the author is kept as author", byline[0]?.author === "Aisha Malik");
// THE BUG THIS CATCHES (2026-12-13): `outlet` used to fall back to the author, so the briefing credited a person
// as the paper — and 884 items from eleven feeds looked like 202 different sources.
check("the author is NOT the outlet", byline[0]?.outlet === "techcrunch.com");
// parseFeed itself knows no feed URL — fetchNamedFeeds fills `outlet_url` from it when the item names none.
check("an item without <source> keeps no outlet_url of its own", byline[0]?.outlet_url === null);

console.log("\nparseFeed — what must not throw");
check("empty input", parseFeed("")?.length === 0);
check("junk input", parseFeed("<html><body>nope</body></html>").length === 0);
check("an item without a link is skipped", parseFeed("<rss><item><title>ohne Link</title></item></rss>").length === 0);
check("an item without a title is skipped", parseFeed("<rss><item><link>https://a.de/x</link></item></rss>").length === 0);
check("a broken date is null, not a crash", parseFeed("<rss><item><title>T</title><link>https://a.de/x</link><pubDate>kaputt</pubDate></item></rss>")[0]?.published_at === null);

console.log("\nNAMED_FEEDS — the list that was measured");
check("it is not empty", NAMED_FEEDS.length >= 8);
check("every entry is an https feed url", NAMED_FEEDS.every((u) => /^https:\/\//.test(u)));
check("no duplicates", new Set(NAMED_FEEDS).size === NAMED_FEEDS.length);

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) {
  console.log("FAILURES ABOVE");
  process.exitCode = 1;
}
