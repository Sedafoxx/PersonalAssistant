// THE MEDIUM CHOOSER, pinned — because a chooser that lies is worse than no chooser.
//
// His goal (2026-10-06): "replace my doom scrolling with insightful short blocks of information ... maybe a
// dropdown at the top: podcast / video / articles / threads ... then i can go to threads". The dangerous
// part is not the UI, it is the GROUPING: if "threads" silently includes Hacker News posts, his five-minute
// tab becomes a ten-minute reading list, and if an unknown medium quietly narrows to nothing, an empty tab
// looks like a broken feed. Both are pinned here.
//
// Run: npm run feed:medium:test

import {
  FEED_MEDIUMS,
  matchesMedium,
  mediumDef,
  parseMedium,
  type FeedMedium,
} from "../src/lib/feed-mediums";

let pass = 0;
let fail = 0;

function check(name: string, ok: boolean, detail = ""): void {
  if (ok) {
    pass++;
    console.log(`PASS  ${name}${detail ? `  (${detail})` : ""}`);
  } else {
    fail++;
    console.log(`FAIL  ${name}${detail ? `  (${detail})` : ""}`);
  }
}

const item = (kind: string, platform: string) => ({ kind, platform });

const youtube = item("video", "youtube");
const spotify = item("podcast", "spotify");
const apple = item("podcast", "apple");
const web = item("article", "web");
const hackerNews = item("post", "hn");
const arxiv = item("post", "arxiv");
const bsky = item("post", "bluesky");

const inMedium = (medium: FeedMedium) =>
  [youtube, spotify, apple, web, hackerNews, arxiv, bsky]
    .filter((i) => matchesMedium(i, medium))
    .map((i) => i.platform);

function main(): void {
  console.log("The feed's mediums.\n");

  check(
    "1. every medium is defined exactly once, and 'all' takes everything",
    FEED_MEDIUMS.length === 5 &&
      new Set(FEED_MEDIUMS.map((m) => m.value)).size === 5 &&
      FEED_MEDIUMS[0].value === "all" &&
      inMedium("all").length === 7,
    FEED_MEDIUMS.map((m) => m.value).join(", ")
  );

  // THE ONE THAT MATTERS FOR HIS USE: threads is the SHORT medium, so it must not be padded with links.
  check(
    "2. threads is social posts only — HN and arXiv are NOT in it",
    inMedium("threads").join(",") === "bluesky",
    inMedium("threads").join(",") || "(empty)"
  );

  check(
    "3. articles are text: web articles plus HN/arXiv links, and no social posts",
    inMedium("article").join(",") === "web,hn,arxiv",
    inMedium("article").join(",") || "(empty)"
  );

  check(
    "4. podcast covers both providers, video only videos",
    inMedium("podcast").join(",") === "spotify,apple" && inMedium("video").join(",") === "youtube",
    `${inMedium("podcast").join(",")} | ${inMedium("video").join(",")}`
  );

  // An unwritten medium means ALL. A typo must never look like an empty feed.
  check(
    "5. an unknown or missing medium falls back to ALL, never to nothing",
    parseMedium(null) === "all" &&
      parseMedium("") === "all" &&
      parseMedium("PODCASTS") === "all" &&
      parseMedium(" podcast ") === "podcast" &&
      parseMedium("threads") === "threads",
    `${parseMedium(null)} / ${parseMedium("PODCASTS")} / ${parseMedium(" podcast ")}`
  );

  // The DB clauses and the in-memory matcher must describe the same rule. They cannot be compared
  // automatically (one is PostgREST syntax), so the rule they both encode is asserted explicitly here:
  check(
    "6. the query clauses exist for every medium except ALL (so the pool is filtered in the database)",
    FEED_MEDIUMS.every((m) => (m.value === "all" ? m.clauses.length === 0 : m.clauses.length > 0)) &&
      mediumDef("threads").clauses.join(",") === "platform.eq.bluesky" &&
      mediumDef("article").clauses.join(",") === "kind.eq.article,platform.in.(hn,arxiv)",
    mediumDef("article").clauses.join(" | ")
  );

  check(
    "7. every medium says what it contains (a grouping he has to guess is a grouping he cannot trust)",
    FEED_MEDIUMS.every((m) => m.hint.length > 20 && m.label.length > 0),
    FEED_MEDIUMS.map((m) => m.label).join(", ")
  );

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}

main();
