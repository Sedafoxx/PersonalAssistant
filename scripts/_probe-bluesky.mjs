// Why does he never see a Bluesky post in the feed?
// Run: node --env-file=.env.local --import tsx scripts/_probe-bluesky.mjs
//
// It asks the SAME question the app asks, with the same parameters, and follows the candidate all the
// way to the database — because there are four places a post can die (the source, the like floor, the
// validator, the store) and guessing which one is how you fix the wrong thing.

import { readFileSync } from "fs";
import { validate } from "../src/lib/feed-sources.ts";

const env = Object.fromEntries(
  readFileSync(".env.local", "utf8")
    .split(/\r?\n/)
    .filter((l) => l && !l.startsWith("#") && l.includes("="))
    .map((l) => {
      const i = l.indexOf("=");
      return [l.slice(0, i).trim(), l.slice(i + 1).trim()];
    })
);
const headers = { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}` };

// With --refresh it first asks the DEPLOYED app to run a discovery round, so the check is end to end:
// source → candidate → validator → store. Without it, it only inspects what is already stored.
if (process.argv.includes("--refresh")) {
  const res = await fetch("https://personal-assistant-two-pi.vercel.app/api/feed/refresh", {
    headers: { Authorization: `Bearer ${env.CRON_SECRET}` },
  });
  console.log(`feed refresh on the live app: http ${res.status}`);
  console.log(`   ${(await res.text()).slice(0, 200)}\n`);
}

// The concept list, lifted out of the source so this probe asks what the app asks.
const source = readFileSync("src/lib/feed-sources.ts", "utf8");
const conceptBlock = /const NEWS_CONCEPTS[^=]*=\s*\[([\s\S]*?)\]/.exec(source);
const CONCEPTS = [...(conceptBlock?.[1] ?? "").matchAll(/"([^"]+)"/g)].map((m) => m[1]);
console.log(`concepts in the source: ${CONCEPTS.length}`);
console.log(`   ${CONCEPTS.join(" | ")}\n`);

// The host is READ OUT OF THE SOURCE, not typed here: a probe that hardcodes its own idea of the URL
// cannot tell you the app is broken, because it is testing the probe. (This one originally hardcoded
// the dead host, which is why it reported the same 403 the app was silently swallowing.)
const HOST = /https:\/\/[a-z.]*bsky[a-z.]*\/xrpc\/app\.bsky\.feed\.searchPosts/.exec(source)?.[0];
if (!HOST) throw new Error("could not find the bluesky search URL in src/lib/feed-sources.ts");
console.log(`host taken from the source: ${HOST}\n`);
const search = (q) => `${HOST}?q=${encodeURIComponent(q)}&limit=5&sort=top`;

let raw = 0;
let passedFloor = 0;
const survivors = [];

for (const concept of CONCEPTS) {
  let posts = [];
  let status = "?";
  try {
    const res = await fetch(search(concept));
    status = res.status;
    if (res.ok) posts = (await res.json()).posts ?? [];
  } catch (err) {
    status = `threw: ${err.message}`;
  }
  const kept = posts.filter((p) => (p.likeCount ?? 0) >= 2);
  raw += posts.length;
  passedFloor += kept.length;
  console.log(
    `${concept.padEnd(32)} http ${String(status).padEnd(4)} ${String(posts.length).padStart(2)} posts, ` +
      `${kept.length} over the like floor` +
      (posts.length ? `  (likes: ${posts.map((p) => p.likeCount ?? 0).join(",")})` : "")
  );
  for (const p of kept) {
    survivors.push({
      concept,
      url: `https://bsky.app/profile/${p.author?.handle}/post/${p.uri?.split("/").pop()}`,
      likes: p.likeCount ?? 0,
      text: String(p.record?.text ?? "").replace(/\s+/g, " ").slice(0, 70),
    });
  }
}

console.log(`\nRAW POSTS SEEN      ${raw}`);
console.log(`OVER THE LIKE FLOOR ${passedFloor}`);

// The validator is the next gate: a post survives it only if bsky.app answers with real HTML.
console.log(`\nVALIDATOR (does the link resolve to something readable?)`);
for (const s of survivors.slice(0, 6)) {
  const ok = await validate({ url: s.url, kind: "post", platform: "bluesky", title: s.text, creator: "", summary: "", published_at: null, duration_seconds: null, image_url: null });
  console.log(`   ${ok ? "PASS" : "FAIL"}  ${s.likes} likes  ${s.text.slice(0, 50)}`);
}
if (!survivors.length) console.log("   (nothing to validate — the loss happens earlier)");

// And what actually reached the database.
console.log(`\nWHAT IS STORED`);
for (const table of ["feed_items", "feed_pool", "feed_candidates"]) {
  const res = await fetch(`${env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/${table}?select=platform,kind&limit=5000`, { headers });
  if (!res.ok) {
    console.log(`   ${table.padEnd(18)} ${res.status} ${(await res.text()).slice(0, 60)}`);
    continue;
  }
  const rows = await res.json();
  const byPlatform = {};
  const byKind = {};
  for (const r of rows) {
    byPlatform[r.platform ?? "(none)"] = (byPlatform[r.platform ?? "(none)"] ?? 0) + 1;
    byKind[r.kind ?? "(none)"] = (byKind[r.kind ?? "(none)"] ?? 0) + 1;
  }
  console.log(`   ${table.padEnd(18)} ${rows.length} rows`);
  console.log(`      by platform: ${JSON.stringify(byPlatform)}`);
  console.log(`      by kind:     ${JSON.stringify(byKind)}`);
}
