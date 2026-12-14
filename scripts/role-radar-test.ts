// THE ROLE RADAR'S RULES, ASSERTED (2026-12-12).
//
// The feature is a judgement call by a model, so the parts that must never be left to it are pure functions
// here: which duplicate is the same story, which item may not be stored at all, how long a "why" may be, and
// what happens when the model's JSON is junk. Everything below runs without a model call or a database write,
// which is why it belongs in the cheap tier.
//
// The one failure this suite is built around: three items that are all the same kind of news, each with a
// sentence that restates its headline. That is a feed, and the whole point of the radar was to not be one.
import {
  MAX_ITEMS,
  MAX_PER_HOUSE,
  MAX_PER_TAG,
  MIN_SCORE,
  chooseTop,
  clipWhy,
  dedupeCandidates,
  outletOf,
  parseScoreReply,
  tagOf,
  titleOverlap,
  urlNorm,
  type RoleCandidate,
  type ScoredRole,
} from "../src/lib/role-radar";

let pass = 0;
let fail = 0;
function check(name: string, ok: boolean, detail = ""): void {
  if (ok) {
    pass++;
    // "PASS"/"FAIL" prefixes on purpose: scripts/test-all.mjs counts exactly those two words, and a test that
    // prints "ok" is reported as "0 pass / 0 fail" — green, but with no number behind it.
    console.log(`  PASS ${name}`);
  } else {
    fail++;
    console.log(`  FAIL ${name}${detail ? `  (${detail})` : ""}`);
  }
}

function candidate(url: string, title: string, published: string | null = null): RoleCandidate {
  return { url, url_norm: urlNorm(url), title, outlet: outletOf(url), published_at: published, summary: null };
}

function scored(title: string, score: number, tag: ScoredRole["tag"], why: string, published = "2026-12-11"): ScoredRole {
  // ONE HOUSE PER ITEM (2026-12-14): chooseTop now gives a house one slot, so a shared "example.com" would make
  // every fixture item the same outlet — the fixture would hide the rule instead of exercising it.
  const host = `example-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.com`;
  return { ...candidate(`https://${host}/a`, title, published), score, tag, why };
}

const LONG_WHY = "Betrifft deine KI-Champion-Rolle: die Pflichten gelten ab August auch für dich.";

console.log("urlNorm — one article, one canonical URL");
check("absorbs www, trailing slash and case", urlNorm("https://WWW.Heise.de/artikel/") === "heise.de/artikel");
check("drops utm/fbclid parameters", urlNorm("https://heise.de/a?utm_source=x&fbclid=y") === "heise.de/a");
check("keeps a meaningful parameter", urlNorm("https://heise.de/a?id=7") === "heise.de/a?id=7");
check("an empty string stays empty", urlNorm("") === "");
check("garbage does not throw", urlNorm("not a url") === "not a url");

console.log("\noutletOf");
check("strips www", outletOf("https://www.euractiv.com/x") === "euractiv.com");
check("null for junk", outletOf("nope") === null);

console.log("\ntitleOverlap — the same story in other words");
check("identical titles are 1", titleOverlap("EU AI Act: Pflichten ab August", "EU AI Act: Pflichten ab August") === 1);
check("reworded headline overlaps strongly", titleOverlap("EU AI Act Pflichten ab August für Unternehmen", "Ab August: EU AI Act Pflichten für Unternehmen") > 0.6);
check("unrelated titles overlap little", titleOverlap("Tennis drills for beginners", "EU AI Act Pflichten ab August") < 0.2);
check("empty titles are 0", titleOverlap("", "x") === 0);

console.log("\ndedupeCandidates");
const deduped = dedupeCandidates([
  candidate("https://www.heise.de/a", "EU AI Act Pflichten ab August", "2026-12-10"),
  candidate("https://heise.de/a/", "EU AI Act Pflichten ab August", "2026-12-11"),
  candidate("https://other.de/b", "Ab August: EU AI Act Pflichten für Unternehmen", "2026-12-09"),
  candidate("https://third.de/c", "AI product management tooling roundup", "2026-12-09"),
]);
check("same URL twice becomes one", deduped.filter((c) => c.url_norm === "heise.de/a").length === 1);
check("the newest copy of a URL wins", deduped.find((c) => c.url_norm === "heise.de/a")?.published_at === "2026-12-11");
check("a reworded duplicate of the same story is dropped", !deduped.some((c) => c.url_norm === "other.de/b"));
check("a genuinely different story survives", deduped.some((c) => c.url_norm === "third.de/c"));

console.log("\nclipWhy — a why that restates the headline is the failure this feature exists to avoid");
check("keeps a short sentence whole", clipWhy(LONG_WHY) === LONG_WHY);
const clipped = clipWhy("x".repeat(400));
check("a long one is clipped with an ellipsis", clipped.length <= 161 && clipped.endsWith("…"));
check("strips wrapping quotes", clipWhy('"Betrifft deine Rolle: neue Pflichten."') === "Betrifft deine Rolle: neue Pflichten.");
check("collapses whitespace", clipWhy("a\n\n  b") === "a b");
check("never leaves a trailing comma before the ellipsis", !/[,;:]…$/.test(clipWhy(`${"wort ".repeat(60)},`)));

console.log("\nparseScoreReply — the model's JSON, defensively");
const parsed = parseScoreReply('Hier das Ergebnis: {"items":[{"i":1,"score":5,"tag":"register","why":"' + LONG_WHY + '"}]}', 2);
check("reads JSON out of prose", parsed.length === 1 && parsed[0].score === 5);
check("keeps a known tag", parsed[0]?.tag === "register");
check("an out-of-range index is skipped, not guessed", parseScoreReply('{"items":[{"i":9,"score":5,"why":"x"}]}', 3).length === 0);
check("a score is clamped into 1..5", parseScoreReply('{"items":[{"i":1,"score":42,"why":"' + LONG_WHY + '"}]}', 1)[0]?.score === 5);
check("an unknown tag falls back to industry", tagOf("hype") === "industry");
check("junk returns nothing", parseScoreReply("kein json", 3).length === 0);
check("an empty why is dropped", parseScoreReply('{"items":[{"i":1,"score":5,"why":""}]}', 1).length === 0);

console.log("\nchooseTop — three, never three of a kind, nothing below the floor");
const pool = [
  scored("Regulierung A", 5, "register", LONG_WHY),
  scored("Regulierung B", 5, "register", LONG_WHY),
  scored("Regulierung C", 5, "register", LONG_WHY),
  scored("Werkzeug D", 4, "tooling", LONG_WHY),
  scored("Markt E", 4, "industry", LONG_WHY),
  scored("Hype F", MIN_SCORE - 1, "industry", LONG_WHY),
];
const top = chooseTop(pool);
check(`at most ${MAX_ITEMS} items`, top.length <= MAX_ITEMS);
check(`never more than ${MAX_PER_TAG} of one tag`, ["register", "tooling", "industry"].every((t) => top.filter((i) => i.tag === t).length <= MAX_PER_TAG));
check("three regulation items cannot fill the briefing", top.filter((i) => i.tag === "register").length === 2);
check("an item below the floor is not stored", !top.some((i) => i.title === "Hype F"));
check("the highest score comes first", top[0]?.score === 5);
check("a why under 40 characters disqualifies the item", chooseTop([scored("Kurz", 5, "industry", "zu kurz")]).length === 0);
// The exact sentence the second live run stored: 44 characters, restates the topic, would fit any reader.
check(
  "a long why that does not address him is rejected",
  chooseTop([scored("Thema", 5, "register", "EU AI Act Frist betrifft die KI-Governance im Unternehmen.")]).length === 0
);
check(
  "a why that names him passes",
  chooseTop([scored("Thema", 5, "register", LONG_WHY)]).length === 1
);
check("a thin day stores fewer, not padded", chooseTop([scored("Nur eins", 5, "register", LONG_WHY)]).length === 1);
check("an empty pool is an empty briefing", chooseTop([]).length === 0);
check(
  "same score, the newer story wins",
  chooseTop([
    scored("Aelteste", 4, "industry", LONG_WHY, "2026-12-01"),
    scored("Neueste", 4, "tooling", LONG_WHY, "2026-12-11"),
  ])[0]?.title === "Neueste"
);

console.log("\nchooseTop — one house, one slot (the morning two simonwillison posts filled 2 of 3)");
// The real 2026-12-14 briefing: two posts from one personal blog, different tags, both score 4 — nothing else
// in this file looked at the house.
const oneHouse = [
  scored("Post eins", 5, "tooling", LONG_WHY),
  scored("Post zwei", 5, "industry", LONG_WHY),
  scored("Anderes Haus", 4, "register", LONG_WHY),
].map((s, idx) => (idx < 2 ? { ...s, outlet: "simonwillison.net" } : s));
const diverse = chooseTop(oneHouse);
check(
  `never more than ${MAX_PER_HOUSE} item per outlet`,
  diverse.filter((i) => i.outlet === "simonwillison.net").length === MAX_PER_HOUSE
);
check(
  "the freed slot goes to another house instead of dying",
  diverse.length === 2 && diverse.some((i) => i.outlet !== "simonwillison.net")
);
check(
  "an item with no known outlet is not treated as a duplicate of the next one",
  chooseTop([
    { ...scored("Ohne Haus A", 5, "tooling", LONG_WHY), outlet: null },
    { ...scored("Ohne Haus B", 5, "industry", LONG_WHY), outlet: null },
  ]).length === 2
);

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) {
  console.log("FAILURES ABOVE");
  process.exitCode = 1;
}
