// THROWAWAY: Tavily vs. our own RSS, on the same six queries, the same morning (2026-12-13).
//
// He asked whether the "third party" could be replaced. The answer must be numbers, not taste:
//   · how many candidates each source returns for the radar's queries,
//   · how many of those carry a real publisher link (not a news.google.com redirect) and a picture,
//   · and how many survive the SCORER — because twenty items the model throws away are worth less than five it
//     keeps.
//
// Run (needs Tavily for the comparison, so plain .env.local):
//   node scripts/_run-as-deepseek.mjs node --env-file=.env.local --import tsx scripts/_probe-news-sources.ts
import { fetchGoogleNews, type FeedItem } from "../src/lib/news-rss";
import { searchArticles } from "../src/lib/feed-sources";
import { MIN_SCORE, ROLE_QUERIES, dedupeCandidates, scoreRoleCandidates, type RoleCandidate } from "../src/lib/role-radar";

function fromRss(items: FeedItem[]): RoleCandidate[] {
  return items.map((i) => ({
    url: i.link,
    url_norm: i.link.toLowerCase(),
    title: i.title,
    outlet: i.outlet,
    published_at: i.published_at,
    summary: i.summary,
  }));
}

async function main(): Promise<void> {
  const perQuery: { query: string; tavily: number; rss: number }[] = [];
  const tavilyAll: RoleCandidate[] = [];
  const rssAll: RoleCandidate[] = [];
  const rssRaw: FeedItem[] = [];

  for (const query of ROLE_QUERIES) {
    const [tav, rss] = await Promise.all([searchArticles(query).catch(() => []), fetchGoogleNews(query).catch(() => [])]);
    perQuery.push({ query, tavily: tav.length, rss: rss.length });
    tavilyAll.push(
      ...tav.map((c) => ({
        url: c.url,
        url_norm: c.url.toLowerCase(),
        title: c.title,
        outlet: (c as { outlet?: string | null }).outlet ?? null,
        published_at: c.published_at ?? null,
        summary: c.summary ?? null,
      }))
    );
    rssAll.push(...fromRss(rss));
    rssRaw.push(...rss);
  }

  console.log("per query:  tavily | rss");
  for (const row of perQuery) console.log(`  ${String(row.tavily).padStart(3)} | ${String(row.rss).padStart(3)}   ${row.query}`);

  const googleLinks = rssRaw.filter((i) => /news\.google\.com/i.test(i.link)).length;
  const withImage = rssRaw.filter((i) => i.image).length;
  const withDate = rssRaw.filter((i) => i.published_at).length;
  const withOutlet = rssRaw.filter((i) => i.outlet).length;
  console.log(
    `\nrss raw: ${rssRaw.length} · google-redirect links: ${googleLinks} · with image: ${withImage} · ` +
      `with date: ${withDate} · with outlet: ${withOutlet}`
  );

  const tavilyUnique = dedupeCandidates(tavilyAll);
  const rssUnique = dedupeCandidates(rssAll);
  const bothUnique = dedupeCandidates([...tavilyAll, ...rssAll]);
  console.log(
    `unique after dedupe: tavily ${tavilyUnique.length} · rss ${rssUnique.length} · both together ${bothUnique.length}`
  );

  for (const [label, set] of [
    ["TAVILY", tavilyUnique],
    ["RSS", rssUnique],
    ["BOTH", bothUnique],
  ] as const) {
    const scored = await scoreRoleCandidates(set);
    const kept = scored.filter((s) => s.score >= MIN_SCORE);
    console.log(`\n${label}: ${set.length} candidates → ${kept.length} at ${MIN_SCORE}+`);
    for (const s of kept.sort((a, b) => b.score - a.score).slice(0, 6)) {
      console.log(`  ${s.score}/5 ${s.tag.padEnd(8)} ${s.title.slice(0, 70)}  (${s.outlet ?? "?"})`);
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
