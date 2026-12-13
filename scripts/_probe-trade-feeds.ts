// THROWAWAY: which FACHZEITSCHRIFTEN answer, and with what? (2026-12-13)
//
// His correction: "ich lese grad eh nix … mir gehts auch nicht nur um österreichische news sondern um news
// generell … fachzeitschriften machen auch sinn". So the list to test is the trade press of his craft — product
// management and applied AI — plus the career ladder he has open in his own note ("nur Fachbereich oder auch
// Rollenweg CEO/CIO/CTO").
//
// Same measurement as the publisher probe: does it answer, how many items, direct links, images, dates — and the
// first headline, because "why not" is usually visible in it.
//
// Run: node --env-file=.env.local --import tsx scripts/_probe-trade-feeds.ts
import { parseFeed } from "../src/lib/news-rss";

const CANDIDATES: [string, string][] = [
  ["Lenny's Newsletter", "https://www.lennysnewsletter.com/feed"],
  ["Mind the Product", "https://www.mindtheproduct.com/feed/"],
  ["Product Talk", "https://www.producttalk.org/feed/"],
  ["Stratechery", "https://stratechery.com/feed/"],
  ["The Batch (DeepLearning.AI)", "https://www.deeplearning.ai/the-batch/feed/"],
  ["Import AI (Jack Clark)", "https://importai.substack.com/feed"],
  ["Simon Willison", "https://simonwillison.net/atom/everything/"],
  ["Platformer", "https://www.platformer.news/feed"],
  ["TechCrunch AI", "https://techcrunch.com/category/artificial-intelligence/feed/"],
  ["The Verge AI", "https://www.theverge.com/rss/ai-artificial-intelligence/index.xml"],
  ["Ars Technica AI", "https://arstechnica.com/ai/feed/"],
  ["MIT Technology Review", "https://www.technologyreview.com/feed/"],
  ["O'Reilly Radar", "https://feeds.feedburner.com/oreilly/radar"],
  ["InfoQ", "https://feed.infoq.com/"],
  ["Harvard Business Review", "https://feeds.hbr.org/harvardbusiness"],
  ["a16z", "https://a16z.com/feed/"],
  ["smol.ai news", "https://news.smol.ai/rss.xml"],
  ["Sifted", "https://sifted.eu/feed"],
  ["Tech.eu", "https://tech.eu/feed/"],
  ["EU-Startups", "https://www.eu-startups.com/feed/"],
  ["IAPP (privacy/AI governance)", "https://iapp.org/news/rss/"],
  ["Future of Life Institute", "https://futureoflife.org/feed/"],
  ["One Useful Thing (Ethan Mollick)", "https://www.oneusefulthing.org/feed"],
  ["Product Compass (Paweł Huryn)", "https://www.productcompass.pm/feed"],
  ["AI Supremacy", "https://aisupremacy.substack.com/feed"],
  ["Dataconomy", "https://dataconomy.com/feed/"],
  ["VentureBeat AI", "https://venturebeat.com/category/ai/feed/"],
  ["ZDNet AI", "https://www.zdnet.com/topic/artificial-intelligence/rss.xml"],
];

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36";

async function main(): Promise<void> {
  const rows: { name: string; url: string; status: string; items: number; direct: number; images: number; dates: number; sample: string }[] = [];
  for (const [name, url] of CANDIDATES) {
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": UA, Accept: "application/rss+xml,application/atom+xml,application/xml,text/xml" },
        signal: AbortSignal.timeout(12_000),
      });
      const text = res.ok ? await res.text() : "";
      const items = res.ok ? parseFeed(text) : [];
      rows.push({
        name,
        url,
        status: String(res.status),
        items: items.length,
        direct: items.filter((i) => !/news\.google\.com/i.test(i.link)).length,
        images: items.filter((i) => i.image).length,
        dates: items.filter((i) => i.published_at).length,
        sample: items[0]?.title?.slice(0, 64) ?? "",
      });
    } catch (err) {
      rows.push({
        name,
        url,
        status: `ERR`,
        items: 0,
        direct: 0,
        images: 0,
        dates: 0,
        sample: err instanceof Error ? err.message.slice(0, 40) : "",
      });
    }
  }

  console.log("status  items  direct  images  dates  source");
  for (const r of rows) {
    console.log(
      `${r.status.padEnd(6)} ${String(r.items).padStart(5)} ${String(r.direct).padStart(7)} ${String(r.images).padStart(7)} ` +
        `${String(r.dates).padStart(6)}  ${r.name.padEnd(28)} ${r.url}${r.sample ? `\n              → ${r.sample}` : r.sample ? "" : ""}`
    );
  }
  const usable = rows.filter((r) => r.items > 0 && r.direct === r.items);
  console.log(`\nusable (all links direct): ${usable.length}/${rows.length} — ${usable.map((r) => r.name).join(", ")}`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
