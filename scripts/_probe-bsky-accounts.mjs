// WHICH NAMED BLUESKY ACCOUNTS ACTUALLY EXIST, AND ARE WORTH FOLLOWING?
//
// Written before a single handle goes into the source (2026-10-06). His goal is that Threads becomes a place
// he opens on purpose — "then i can go to threads and consume these bits of information" — so the accounts
// have to be real, active and relevant. A handle I invented would produce a source that contributes nothing,
// which is the exact failure the medium chooser just made visible.
//
// It uses app.bsky.feed.getAuthorFeed, which needs NO account and NO app password. Every handle that answers
// with recent posts (and a little engagement, so it is not a dead repost bot) is a candidate; the ones that
// 404 or come back empty are dropped rather than guessed at.
//
// Run: node scripts/_probe-bsky-accounts.mjs

const HANDLES = [
  // AI research / labs
  "simonwillison.net",
  "karpathy.ai",
  "emollick.bsky.social",
  "garymarcus.bsky.social",
  "natfriedman.bsky.social",
  "hardmaru.bsky.social",
  // Engineering / dev tools / OSS
  "swyx.io",
  "rauchg.com",
  "addyosmani.com",
  "n8n.io",
  // Orgs worth following
  "bsky.app",
  "jay.bsky.team",
  "huggingface.co",
  "hf.co",
  "github.com",
  "arxiv.org",
];

const DAY = 24 * 60 * 60 * 1000;

async function feed(handle) {
  const url = `https://api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?actor=${encodeURIComponent(
    handle
  )}&limit=10&filter=posts_no_replies`;
  try {
    const res = await fetch(url, { headers: { Accept: "application/json" } });
    if (!res.ok) return { handle, status: res.status, posts: [] };
    const data = await res.json();
    const posts = (data.feed ?? []).map((row) => ({
      text: row.post?.record?.text ?? "",
      likes: row.post?.likeCount ?? 0,
      at: row.post?.indexedAt ? Date.parse(row.post.indexedAt) : null,
      uri: row.post?.uri ?? "",
    }));
    return { handle, status: 200, posts };
  } catch (err) {
    return { handle, status: `err:${err.message}`, posts: [] };
  }
}

async function main() {
  const now = Date.now();
  const rows = [];

  for (const handle of HANDLES) {
    const r = await feed(handle);
    const newest = r.posts[0]?.at ?? null;
    const ageDays = newest ? Math.round((now - newest) / DAY) : null;
    const topLikes = r.posts.reduce((m, p) => Math.max(m, p.likes), 0);
    rows.push({ ...r, ageDays, topLikes });

    const verdict =
      r.status !== 200
        ? `UNUSABLE (${r.status})`
        : r.posts.length === 0
          ? "UNUSABLE (no posts)"
          : ageDays !== null && ageDays > 90
            ? `STALE (newest ${ageDays}d ago)`
            : `OK (newest ${ageDays}d ago, ${r.posts.length} posts, top ${topLikes} likes)`;

    console.log(`${handle.padEnd(28)} ${verdict}`);
    if (r.status === 200 && r.posts[0]) {
      console.log(`    "${(r.posts[0].text || "").replace(/\s+/g, " ").slice(0, 100)}"`);
    }
  }

  const usable = rows.filter((r) => r.status === 200 && r.posts.length > 0 && (r.ageDays ?? 999) <= 90);
  console.log(
    `\n${usable.length} of ${HANDLES.length} usable: ${usable.map((r) => r.handle).join(", ")}`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
