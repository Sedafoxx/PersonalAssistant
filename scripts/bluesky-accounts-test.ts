// THE NAMED-ACCOUNT SOURCE, pinned — without touching the network.
//
// Why this file exists at all (2026-10-06): the keyword source "ran" for its entire life contributing zero
// items while looking healthy, and every source in this app returns [] on failure by design. The part of this
// source that can be wrong is the MAPPING — a repost attributed to the wrong author, a reply fragment, a
// post whose URL does not resolve — so the mapping is a pure function and it is checked here. The fetching
// (which only moves bytes) is checked by the probe against the live API.
//
// Run: npm run bluesky:test

import { BLUESKY_ACCOUNTS, parseAuthorFeed } from "../src/lib/bluesky-accounts";
import { matchesMedium } from "../src/lib/feed-mediums";
import { isNewsPlatform } from "../src/lib/feed-sources";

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

const HANDLE = "simonwillison.net";

const ownPost = (text: string, rkey: string, at = "2026-10-05T08:00:00.000Z") => ({
  post: {
    uri: `at://did:plc:abc/app.bsky.feed.post/${rkey}`,
    indexedAt: at,
    likeCount: 3,
    author: { handle: HANDLE },
    record: { text },
  },
});

function main(): void {
  console.log("Bluesky by named account.\n");

  // 1. The mapping everything else depends on.
  const feed = {
    feed: [
      ownPost("A real post about agents.\n\nWith a second paragraph.", "aaa"),
      // A repost: the account did not write it, so it must not appear as its voice.
      { reason: { $type: "app.bsky.feed.defs#reasonRepost" }, post: { ...ownPost("Someone else's words.", "bbb").post, author: { handle: "other.bsky.social" } } },
      // A reply: a fragment of a conversation that is not in the feed.
      { post: { ...ownPost("Replying to a thread", "ccc").post, record: { text: "Replying to a thread", reply: { root: { uri: "at://x" } } } } },
      // Not this account's post at all.
      { post: { ...ownPost("Hijacked", "ddd").post, author: { handle: "other.bsky.social" } } },
      // Whitespace only: nothing to show.
      ownPost("   \n  ", "eee"),
      // Longer than the 120-char title limit and full of hard-wrapped whitespace, so the truncation and the
      // collapsing are both actually exercised.
      ownPost(
        `A long post about the state of coding agents.\n\n     It argues that the interesting part is not ` +
          `the model but the harness around it, and that most teams under-invest there. `.padEnd(400, "x"),
        "fff"
      ),
    ],
  };
  const parsed = parseAuthorFeed(feed, HANDLE, 10);

  check(
    "1. only the account's OWN text survives: 2 of 6 rows, reposts and replies gone",
    parsed.length === 2 && parsed[0].title.startsWith("A real post about agents"),
    `${parsed.length} post(s): ${parsed.map((p) => p.title.slice(0, 24)).join(" | ")}`
  );

  check(
    "2. the URL is a real bsky.app post permalink built from the rkey",
    parsed[0].url === `https://bsky.app/profile/${HANDLE}/post/aaa`,
    parsed[0].url
  );

  const long = parsed[1];
  check(
    "3. whitespace is collapsed, the title is cut at 120, and the summary keeps more of the post",
    parsed[0].title === "A real post about agents. With a second paragraph." &&
      !/[\n\r]| {2,}/.test(long.title) &&
      !/[\n\r]| {2,}/.test(long.summary) &&
      long.title.length === 120 &&
      long.summary.length > long.title.length &&
      parsed[0].published_at === "2026-10-05T08:00:00.000Z",
    `long: title ${long.title.length} chars, summary ${long.summary.length} chars`
  );

  // 4. A missing or wrong payload must produce nothing rather than throw: this code runs inside a sweep
  // where one bad response must not empty the other five accounts.
  check(
    "4. a garbage payload yields nothing instead of throwing",
    parseAuthorFeed(null, HANDLE).length === 0 &&
      parseAuthorFeed({ feed: "nonsense" }, HANDLE).length === 0 &&
      parseAuthorFeed({}, HANDLE).length === 0 &&
      parseAuthorFeed({ feed: [{ post: { record: { text: "no uri at all" } } }] }, HANDLE).length === 0
  );

  check(
    "5. the limit is honoured (a busy account cannot flood one sweep)",
    parseAuthorFeed({ feed: Array.from({ length: 40 }, (_, i) => ownPost(`post ${i}`, `r${i}`)) }, HANDLE, 10)
      .length === 10
  );

  // 6. The list itself: every handle has to be a handle, and every entry has to say why it is there.
  check(
    "6. every curated account is a plausible handle with a stated reason, and there are no duplicates",
    BLUESKY_ACCOUNTS.length >= 4 &&
      new Set(BLUESKY_ACCOUNTS.map((a) => a.handle)).size === BLUESKY_ACCOUNTS.length &&
      BLUESKY_ACCOUNTS.every(
        (a) => /^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$/.test(a.handle) && a.why.length > 15
      ),
    BLUESKY_ACCOUNTS.map((a) => a.handle).join(", ")
  );

  // 7. THE ONE THAT DECIDES WHETHER THIS FEATURE WORKS: these posts must land in Threads, and they must stay
  // inside the news allowance for the day's picks (same platform as the keyword source, by design).
  const candidate = { kind: "post", platform: "bluesky" };
  check(
    "7. an account post is a Threads item AND a news item (capped in the six, uncapped in the pool)",
    matchesMedium(candidate, "threads") &&
      !matchesMedium(candidate, "article") &&
      isNewsPlatform("bluesky"),
    "kind=post, platform=bluesky"
  );

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}

main();
