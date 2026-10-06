// THE MEDIUM IS A FIRST-CLASS DIMENSION OF THE FEED.
//
// His goal, in his words (2026-10-06): "i want to replace my doom scrolling with insightful short blocks of
// information. i need my feed, but maybe we can put in a dropdown at the top? podcast / video / articles /
// threads. and then i can go to threads and consume these bits of information?"
//
// That is a different question from "which items are good today". It says: when I decide to spend five
// minutes, I decide WHAT KIND first — a podcast needs a walk, a thread needs thirty seconds. So the medium
// is not a filter bolted onto a list; it is the axis the list is organised along, and it has to be honest
// about two things:
//
//   1. WHAT EACH MEDIUM CONTAINS. "Articles" including Hacker News and arXiv is a judgement, not a fact —
//      so it is written down here, once, instead of being implied by a query in three places.
//   2. HOW MUCH OF IT THERE IS. A tab that opens empty is the doom-scroll problem coming back through a
//      different door, which is why the UI shows an empty medium as a stated fact ("nothing cleared the bar
//      today") rather than as a failed load.
//
// The pure matcher is the source of truth for the SHORTLIST (six items, filtered in memory) and for tests;
// the PostgREST clauses are the same rule expressed for the POOL query, which is paged in the database and
// cannot be filtered after the fact without lying about the remaining count.

export type FeedMedium = "all" | "podcast" | "video" | "article" | "threads";

export interface FeedMediumDef {
  value: FeedMedium;
  /** What the chooser says. */
  label: string;
  /** What it means, shown so the grouping is never a guess. */
  hint: string;
  /** Does an item belong to this medium? The rule, in one place. */
  matches: (item: { kind: string; platform: string }) => boolean;
  /**
   * The same rule as PostgREST clauses, for the pool query. Empty = no filter.
   * MULTIPLE CLAUSES ARE ALTERNATIVES (OR): articles are a web article OR an HN/arXiv post.
   */
  clauses: string[];
}

const isPost = (p: string) => p === "hn" || p === "arxiv";

export const FEED_MEDIUMS: FeedMediumDef[] = [
  {
    value: "all",
    label: "All",
    hint: "Everything that cleared the bar, mixed the way the day was ranked.",
    matches: () => true,
    clauses: [],
  },
  {
    value: "podcast",
    label: "Podcasts",
    hint: "Audio — Spotify and Apple. The one medium you can consume while doing something else.",
    matches: (i) => i.kind === "podcast",
    clauses: ["kind.eq.podcast"],
  },
  {
    value: "video",
    label: "Videos",
    hint: "YouTube, checked against a view floor, because a video is the most expensive thing to open.",
    matches: (i) => i.kind === "video",
    clauses: ["kind.eq.video"],
  },
  {
    value: "article",
    label: "Articles",
    hint: "A web article, or a Hacker News / arXiv link — both read as text, neither is a social post.",
    matches: (i) => i.kind === "article" || isPost(i.platform),
    clauses: ["kind.eq.article", "platform.in.(hn,arxiv)"],
  },
  {
    value: "threads",
    label: "Threads",
    hint: "Short social posts (Bluesky). The five-minute medium: a thought, not a commitment.",
    matches: (i) => i.platform === "bluesky",
    clauses: ["platform.eq.bluesky"],
  },
];

export function mediumDef(medium: FeedMedium): FeedMediumDef {
  return FEED_MEDIUMS.find((m) => m.value === medium) ?? FEED_MEDIUMS[0];
}

/**
 * An unknown or missing medium means ALL, never an error and never a silent narrowing.
 *
 * A `?medium=` typo that quietly returned an empty list would look exactly like "the feed is broken",
 * which is the failure this app keeps having to un-learn.
 */
export function parseMedium(value: string | null | undefined): FeedMedium {
  const clean = (value ?? "").trim().toLowerCase();
  const found = FEED_MEDIUMS.find((m) => m.value === clean);
  return found ? found.value : "all";
}

export function matchesMedium(
  item: { kind: string; platform: string },
  medium: FeedMedium
): boolean {
  return mediumDef(medium).matches(item);
}

/**
 * The medium as a list of PostgREST clauses — the shape the POOL query needs.
 *
 * WHY A LIST AND NOT `{ column, values }`, which is the obvious simplification: "Articles" is a web article
 * OR an HN/arXiv link, i.e. an OR across two columns, and a single column with `.eq`/`.in` cannot say that.
 * Either Articles drops HN/arXiv, or Threads swallows them and stops being the five-minute medium. A list of
 * alternative clauses expresses either rule, and an empty list means "no narrowing".
 *
 * An unknown medium returns [] (no narrowing) rather than a clause that matches nothing: an empty feed and a
 * broken filter must never look the same from the screen.
 */
export function mediumFilter(medium: FeedMedium | null | undefined): string[] {
  return mediumDef(parseMedium(medium)).clauses;
}
