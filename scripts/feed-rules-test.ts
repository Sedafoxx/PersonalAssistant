// The two PURE rules behind two of the feed's product decisions, checked without a model call.
//
// 1. APPLES ARE NOT PODCASTS HERE. Apple Podcasts links are unplayable for this user, so they are
//    refused — by the guard at the write path, which is the rule this pins. The source is gone, but
//    a source can come back; a guard with a test cannot come back quietly.
//
// 2. A TAP HAS TO BE TRANSLATED, AND THE TRANSLATION IS THE ALGORITHM. The ranker never sees the
//    word "done"; it sees feedbackBlock()'s sentence, built from feedbackLabel(). That used to be
//    the raw token, so the strongest thing the user can ever say ("I finished it and liked it")
//    reached the model as the word "done" — indistinguishable from a label nobody defined. These
//    checks fail if the wording ever drifts back to the token.
//
// Run: npm run feed:rules:test
import { isApplePodcastUrl } from "../src/lib/feed-sources";
import { feedbackLabel } from "../src/lib/feed";

let passed = 0;
let failed = 0;

function check(name: string, ok: boolean, detail = ""): void {
  if (ok) {
    passed++;
    console.log(`  PASS  ${name}`);
    return;
  }
  failed++;
  console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
}

function main(): void {
  console.log("feed rules\n");

  // --- 1. Apple Podcasts ---------------------------------------------------
  const apples = [
    "https://podcasts.apple.com/de/podcast/folge-4/id1234567?i=100063",
    "https://podcasts.apple.com/us/podcast/foo/id123",
    "https://itunes.apple.com/search?media=podcast&entity=podcastEpisode",
  ];
  for (const url of apples) {
    check(`Apple is refused: ${url.slice(0, 46)}`, isApplePodcastUrl(url) === true);
  }

  const keepers = [
    "https://open.spotify.com/episode/4rOoJ6Egrf8K2IrywzwOMk",
    "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    "https://arxiv.org/abs/2401.00001",
    "https://example.com/podcast/not-apple-episode",
  ];
  for (const url of keepers) {
    check(`not Apple: ${url.slice(0, 46)}`, isApplePodcastUrl(url) === false);
  }
  // A URL the parser cannot read must not throw mid-run: the validator rejects it on its own terms.
  check("an unparseable url is not an Apple url (and does not throw)", isApplePodcastUrl("not a url") === false);
  check("an empty string is not an Apple url", isApplePodcastUrl("") === false);

  // --- 2. what a tap means -------------------------------------------------
  check(
    "done reads as a finished, enjoyed item",
    feedbackLabel("done") === "finished it and liked it",
    feedbackLabel("done")
  );
  // The regression that matters: whatever the wording becomes, it must not be the raw token.
  check("the raw token never reaches the model", feedbackLabel("done") !== "done");
  check(
    "the done label carries the meaning, not just a synonym",
    feedbackLabel("done").includes("liked") && feedbackLabel("done").includes("finished")
  );
  check("save reads as interest without proof of use", feedbackLabel("save") === "saved for later");
  check("not_for_me reads as a refusal", feedbackLabel("not_for_me") === "not for me");
  // An unknown signal must still produce something readable rather than "undefined".
  check(
    "an unknown signal degrades to itself, never to undefined",
    feedbackLabel("something_new") === "something_new"
  );

  console.log(`\n${passed} pass / ${failed} fail`);
  if (failed) process.exitCode = 1;
}

main();
