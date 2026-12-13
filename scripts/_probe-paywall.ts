// THROWAWAY: which outlets actually hand over their text? (2026-12-13)
//
// His question: "Paywall Artikel müssen wir rausnehmen oder? oder glaubst da ist trotzdem was brauchbares dabei".
// The answer has to be per house, because "paywall" is not one thing: derStandard gives everything, Handelsblatt
// marks `[premium]` items and still leaves a teaser, Stratechery gives the free post and hides the rest, Sifted
// lets you read a few and then stops.
//
// So: one item per outlet (two where possible), through the SAME fetchArticleText the issue uses, and the numbers
// that decide it — characters of text, and whether the title says [premium].
//
// Run: node --env-file=.env.local --import tsx scripts/_probe-paywall.ts
import { fetchNamedFeeds } from "../src/lib/news-rss";
import { fetchArticleText } from "../src/lib/role-issue";

async function main(): Promise<void> {
  const items = await fetchNamedFeeds(0); // no cache: read the feeds fresh
  const byOutlet = new Map<string, typeof items>();
  for (const item of items) {
    const key = item.outlet ?? "?";
    const list = byOutlet.get(key) ?? [];
    if (list.length < 2) list.push(item);
    byOutlet.set(key, list);
  }

  console.log(`feeds: ${items.length} items from ${byOutlet.size} outlet(s)\n`);
  console.log("text   premium  outlet / headline");
  const tally: { outlet: string; readable: number; tried: number; chars: number }[] = [];

  for (const [outlet, list] of [...byOutlet.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    let readable = 0;
    let chars = 0;
    for (const item of list) {
      const text = await fetchArticleText(item.link);
      const len = text?.length ?? 0;
      if (len) {
        readable++;
        chars += len;
      }
      const premium = /\[premium\]|\(premium\)|paywall|nur für abonnenten/i.test(item.title) ? "premium" : "       ";
      console.log(`${String(len).padStart(5)}  ${premium}  ${outlet} · ${item.title.slice(0, 56)}`);
    }
    tally.push({ outlet, readable, tried: list.length, chars });
  }

  console.log("\noutlet                     readable  best of");
  for (const t of tally) {
    console.log(`${t.outlet.padEnd(26)} ${t.readable}/${t.tried}       ${Math.round(t.chars / Math.max(1, t.tried))} chars avg`);
  }
  const blocked = tally.filter((t) => t.readable === 0);
  console.log(
    `\nno text at all: ${blocked.length} outlet(s)${blocked.length ? ` — ${blocked.map((b) => b.outlet).join(", ")}` : ""}`
  );
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
