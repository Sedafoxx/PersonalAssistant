// THROWAWAY: which publisher feeds actually work, and do they give what Google News does not? (2026-12-13)
//
// The measurement that sent us here: Google News RSS answers 400 items a day for free, but EVERY link is a
// news.google.com redirect (resolving it server-side returns null — it is a JS page) and no item carries a
// picture. For a magazine that wants a lead image and a real "quelle", that is the wrong half of the trade.
//
// So: a list of plausible publisher feeds, fetched for real. Per feed: does it answer, how many items, is the
// link direct, is there an image, is the date there. The ones that pass become ROLE_FEEDS — chosen by
// measurement, and easy for him to extend.
//
// Run: node --env-file=.env.local --import tsx scripts/_probe-feeds.ts
import { parseFeed } from "../src/lib/news-rss";

const CANDIDATES = [
  "https://www.heise.de/rss/heise-atom.xml",
  "https://www.heise.de/newsticker/heise-atom.xml",
  "https://www.euractiv.de/feed/",
  "https://www.derstandard.at/rss",
  "https://www.diepresse.com/rss",
  "https://www.trend.at/rss",
  "https://www.bigdata-insider.de/feed/",
  "https://www.cio.de/rss",
  "https://www.computerwoche.de/rss",
  "https://www.gruenderszene.de/feed",
  "https://artificialintelligenceact.eu/feed/",
  "https://www.wko.at/rss",
  "https://www.derbrutkasten.com/feed",
  "https://www.techandnature.com/feed",
  "https://digitalaustria.at/feed",
  "https://www.handelsblatt.com/contentexport/feed/technologie",
  "https://www.golem.de/rss.php?feed=RSS2.0",
  "https://t3n.de/rss.xml",
  "https://www.industry-of-things.de/rss",
  "https://www.it-daily.net/feed",
];

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36";

async function main(): Promise<void> {
  const rows: { url: string; status: string; items: number; direct: number; images: number; dates: number; sample: string }[] = [];
  for (const url of CANDIDATES) {
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": UA, Accept: "application/rss+xml,application/xml,text/xml" },
        signal: AbortSignal.timeout(10_000),
      });
      const xml = res.ok ? await res.text() : "";
      const items = res.ok ? parseFeed(xml) : [];
      rows.push({
        url,
        status: String(res.status),
        items: items.length,
        direct: items.filter((i) => !/news\.google\.com/i.test(i.link)).length,
        images: items.filter((i) => i.image).length,
        dates: items.filter((i) => i.published_at).length,
        sample: items[0]?.title?.slice(0, 60) ?? "",
      });
    } catch (err) {
      rows.push({ url, status: `ERR ${err instanceof Error ? err.message.slice(0, 30) : "?"}`, items: 0, direct: 0, images: 0, dates: 0, sample: "" });
    }
  }

  console.log("status  items  direct  images  dates  feed");
  for (const r of rows) {
    console.log(
      `${r.status.padEnd(6)} ${String(r.items).padStart(5)} ${String(r.direct).padStart(7)} ${String(r.images).padStart(7)} ` +
        `${String(r.dates).padStart(6)}  ${r.url}${r.sample ? `\n              → ${r.sample}` : ""}`
    );
  }
  const usable = rows.filter((r) => r.items > 0 && r.direct === r.items);
  console.log(`\nusable as named sources (all links direct): ${usable.length}/${rows.length}`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
