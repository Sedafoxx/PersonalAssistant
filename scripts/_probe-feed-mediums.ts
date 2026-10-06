// HOW MUCH IS ACTUALLY IN EACH MEDIUM?
//
// Written before claiming the chooser works (2026-10-06). He asked for "a dropdown at the top: podcast /
// video / articles / threads ... then i can go to threads and consume these bits of information". A tab
// that opens empty is the doom-scroll problem coming back through a different door, so the volume is part
// of whether this feature is real — and it is the one thing the unit test cannot tell me, because it
// depends on his data.
//
// It calls buildFeedPage directly, i.e. the SAME path the API uses, so it also proves the medium really
// reaches the query (a filter that silently did nothing would show every medium with the pool of "all").
//
// Run: node --env-file=.env.local --import tsx scripts/_probe-feed-mediums.ts

import { buildFeedPage } from "../src/lib/feed";
import { FEED_MEDIUMS } from "../src/lib/feed-mediums";

async function main(): Promise<void> {
  const all = await buildFeedPage({ limit: 1, excludeDay: null });
  console.log(`the whole pool, no medium: ${all.poolSize ?? "?"}\n`);

  for (const m of FEED_MEDIUMS) {
    const page = await buildFeedPage({ medium: m.value, limit: 50, excludeDay: null });
    const kinds = new Map<string, number>();
    for (const entry of page.items) {
      const key = `${entry.item.kind}/${entry.item.platform}`;
      kinds.set(key, (kinds.get(key) ?? 0) + 1);
    }
    const shape = [...kinds.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([k, n]) => `${k} ${n}`)
      .join(", ");

    console.log(
      `${m.value.padEnd(8)} pool=${String(page.poolSize ?? "?").padStart(4)}  ` +
        `page=${String(page.items.length).padStart(2)}  ${shape || "(nothing)"}`
    );

    // For the medium he named as the reason for all this ("then i can go to threads"), the single item
    // matters: it says whether the tab is a place or an apology.
    if (m.value === "threads") {
      for (const entry of page.items) {
        console.log(`         → "${entry.item.title}" (${entry.item.platform}, score ${entry.score})`);
      }
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
