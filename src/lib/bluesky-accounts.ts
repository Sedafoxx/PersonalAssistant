// BLUESKY, BY NAMED ACCOUNT (2026-10-06).
//
// His goal, in his words: "i want to replace my doom scrolling with insightful short blocks of information
// ... maybe we can put in a dropdown at the top? podcast / video / articles / threads. and then i can go to
// threads and consume these bits of information?"
//
// The medium chooser exposed the real problem: Threads held exactly ONE item, because the existing source is
// keyword search (app.bsky.feed.searchPosts) competing for the same 2-a-day news allowance as Hacker News and
// arXiv — a fight a social post nearly always loses. Keyword search was the wrong instrument for a MEDIUM he
// chooses on purpose: it finds whatever is loud about a phrase, not who is worth reading.
//
// A NAMED ACCOUNT IS THE FILTER. app.bsky.feed.getAuthorFeed needs no account, no app password and no OAuth
// — verified from here before a line of this was written — so this adds real volume with no new credential.
//
// WHY THESE ACCOUNTS, AND WHERE THE LIST CAME FROM: every handle below was probed against the live API and
// kept only if it answered with recent posts. Of 16 candidates, 8 were usable; the six kept here serve his
// goals (AI practice, ML research, engineering tooling, automation, one official dev-tool account). Dropped
// on purpose even though they answered: bsky.app and jay.bsky.team — the platform's own accounts post a lot
// about the platform itself, which is volume without insight, and their engagement would dominate the day.
// Their handles do not exist here as accounts at all (the API says 400): karpathy.ai, rauchg.com,
// addyosmani.com, huggingface.co, arxiv.org.
//
// NO LIKE FLOOR HERE, deliberately: the floor in the keyword source is a noise filter for an unknown author.
// For a named account the AUTHOR is the filter, and requiring 2 likes would throw away the quiet, useful
// post — which for these accounts is often the good one. Reposts are skipped: this is the account's own
// voice, not its retweet stream.

import type { Candidate } from "./feed-sources";

export interface BlueskyAccount {
  handle: string;
  /** Why this one — so the list can be argued with instead of obeyed. */
  why: string;
}

export const BLUESKY_ACCOUNTS: BlueskyAccount[] = [
  { handle: "simonwillison.net", why: "AI + practical engineering, long-form thinking in short posts." },
  { handle: "emollick.bsky.social", why: "AI adoption and what it does to real work." },
  { handle: "hardmaru.bsky.social", why: "ML research, papers and events." },
  { handle: "garymarcus.bsky.social", why: "The critical read on AI claims — the other side of the day." },
  { handle: "github.com", why: "Engineering tooling releases, which is what his own projects are made of." },
  { handle: "n8n.io", why: "Automation, the subject he actually builds with." },
];

const UA = "PersonalAssistant/1.0 (+feed reader)";

/** One post the account itself wrote, already reduced to what the feed needs. */
export interface AccountPost {
  url: string;
  title: string;
  creator: string;
  summary: string;
  published_at: string | null;
}

function tidy(text: string): string {
  return String(text ?? "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * The shape of app.bsky.feed.getAuthorFeed, reduced to the posts this account actually wrote.
 *
 * PURE, and that is the point: the mapping is the part that can be wrong (a repost that is not his, a reply
 * fragment, a missing rkey), and it must be checkable without touching the network. The fetching below only
 * moves bytes.
 */
export function parseAuthorFeed(json: unknown, handle: string, limit = 10): AccountPost[] {
  const feed = (json as { feed?: unknown[] } | null)?.feed;
  if (!Array.isArray(feed)) return [];

  const out: AccountPost[] = [];
  for (const row of feed) {
    const entry = row as {
      reason?: unknown;
      post?: {
        uri?: string;
        indexedAt?: string;
        record?: { text?: string; reply?: unknown; createdAt?: string };
        author?: { handle?: string };
      };
    };
    // A repost carries `reason` and belongs to somebody else. This source is the account's OWN voice.
    if (entry.reason) continue;
    const post = entry.post;
    if (!post) continue;
    // A reply's text is a fragment of a conversation that is not here.
    if (post.record?.reply) continue;
    const author = post.author?.handle;
    if (author && author !== handle) continue;

    const rkey = post.uri?.split("/").pop();
    const text = tidy(post.record?.text ?? "");
    if (!rkey || !text) continue;

    out.push({
      url: `https://bsky.app/profile/${handle}/post/${rkey}`,
      title: text.slice(0, 120),
      creator: handle,
      summary: text.slice(0, 300),
      published_at: post.indexedAt ?? post.record?.createdAt ?? null,
    });
    if (out.length >= limit) break;
  }
  return out;
}

async function fetchAuthorFeed(handle: string, limit: number): Promise<AccountPost[] | null> {
  try {
    const res = await fetch(
      `https://api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?actor=${encodeURIComponent(
        handle
      )}&limit=${limit}&filter=posts_no_replies`,
      { headers: { Accept: "application/json", "User-Agent": UA } }
    );
    if (!res.ok) {
      // LOUD, for the reason the keyword source documents at length: every source in this app is
      // best-effort and returns [], so a broken one is indistinguishable from a quiet day. This one was
      // silent for its entire life once.
      console.log(
        `  [feed] bluesky account ${handle} answered http ${res.status} — it contributes nothing this run`
      );
      return null;
    }
    return parseAuthorFeed(await res.json(), handle, limit);
  } catch (err) {
    console.log(`  [feed] bluesky account ${handle} failed (${(err as Error).message})`);
    return null;
  }
}

/**
 * Every curated account, fetched in parallel. Never throws: one account failing leaves the others' posts.
 *
 * These carry platform "bluesky" and kind "post" like the keyword source, and that is intentional — the day's
 * six picks keep their 2-a-day news allowance (so a feed of six posts cannot happen), while the POOL, which is
 * what the Threads tab scrolls, is not capped at all. Same platform, two different jobs.
 */
export async function blueskyAccountCandidates(limitPerAccount = 10): Promise<Candidate[]> {
  const results = await Promise.all(
    BLUESKY_ACCOUNTS.map((a) => fetchAuthorFeed(a.handle, limitPerAccount))
  );

  const out: Candidate[] = [];
  for (const posts of results) {
    for (const p of posts ?? []) {
      out.push({
        url: p.url,
        kind: "post",
        platform: "bluesky",
        title: p.title,
        creator: p.creator,
        summary: p.summary,
        published_at: p.published_at,
        duration_seconds: null,
        image_url: null,
      });
    }
  }
  return out;
}
